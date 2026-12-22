package eu.wjbank.core.configuration;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import org.springframework.web.filter.OncePerRequestFilter;

/** Bounds direct loopback API requests as well as BFF traffic. No forwarded hostname/IP trust. */
public final class RequestBoundaryFilter extends OncePerRequestFilter {
    static final int LIMIT=8192;
    private final String cloudHost;
    public RequestBoundaryFilter(){this(null);}
    public RequestBoundaryFilter(String cloudHost){this.cloudHost=cloudHost;}
    @Override protected boolean shouldNotFilter(HttpServletRequest r){return !r.getRequestURI().startsWith("/api/v1/");}
    @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain)throws ServletException,IOException{
        response.setHeader("Cache-Control","no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        String host=request.getHeader("Host"),origin=request.getHeader("Origin"),site=request.getHeader("Sec-Fetch-Site");
        if(!(cloudHost==null?RequestBoundaryPolicy.localHost(host):cloudHost.equals(host))){deny(response,403,"LOCAL_ONLY");return;}
        if((cloudHost!=null&&(origin!=null||site!=null))||(cloudHost==null&&((origin!=null&&!origin.equals("http://"+host))||(site!=null&&!("same-origin".equals(site)||"none".equals(site)))))){
            deny(response,403,"ORIGIN_REJECTED");return;
        }
        String encoding=request.getHeader("Content-Encoding");
        if(encoding!=null&&!"identity".equalsIgnoreCase(encoding)){deny(response,415,"ENCODING_REJECTED");return;}
        if(request.getContentLengthLong()>LIMIT){deny(response,413,"BODY_TOO_LARGE");return;}
        if(!"POST".equals(request.getMethod())){
            if(request.getContentLengthLong()>0||request.getHeader("Transfer-Encoding")!=null){deny(response,400,"BODY_NOT_ALLOWED");return;}
            chain.doFilter(request,response);return;
        }
        if((request.getContentLengthLong()>0||request.getHeader("Transfer-Encoding")!=null)&&!RequestBoundaryPolicy.json(request.getContentType())){
            deny(response,415,"JSON_REQUIRED");return;
        }
        byte[] bytes=request.getInputStream().readNBytes(LIMIT+1);
        if(bytes.length>LIMIT){deny(response,413,"BODY_TOO_LARGE");return;}
        if(bytes.length>0){
            if(!RequestBoundaryPolicy.json(request.getContentType())){deny(response,415,"JSON_REQUIRED");return;}
            String document;
            try{document=StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();}
            catch(CharacterCodingException bad){deny(response,400,"INVALID_UTF8");return;}
            if(!StrictJsonBoundary.validObject(document)){deny(response,400,"INVALID_JSON");return;}
        }
        chain.doFilter(new BoundedRequest(request,bytes),response);
    }
    private static void deny(HttpServletResponse res,int status,String code)throws IOException{
        res.setStatus(status);res.setContentType("application/json");res.setHeader("Cache-Control","no-store");
        res.getWriter().write("{\"code\":\""+code+"\"}");
    }
    private static final class BoundedRequest extends HttpServletRequestWrapper{
        private final byte[] body;
        BoundedRequest(HttpServletRequest r,byte[] body){super(r);this.body=body;}
        @Override public int getContentLength(){return body.length;}
        @Override public long getContentLengthLong(){return body.length;}
        @Override public ServletInputStream getInputStream(){
            ByteArrayInputStream stream=new ByteArrayInputStream(body);
            return new ServletInputStream(){
                @Override public int read(){return stream.read();}
                @Override public int read(byte[] b,int off,int len){return stream.read(b,off,len);}
                @Override public boolean isFinished(){return stream.available()==0;}
                @Override public boolean isReady(){return true;}
                @Override public void setReadListener(ReadListener listener){throw new IllegalStateException("Synchronous API only");}
            };
        }
        @Override public BufferedReader getReader(){return new BufferedReader(new InputStreamReader(getInputStream(),StandardCharsets.UTF_8));}
        @Override public String getCharacterEncoding(){return "UTF-8";}
    }
}
