package eu.wjbank.core.configuration;

import java.util.Locale;

public final class RequestBoundaryPolicy {
    private RequestBoundaryPolicy(){}
    public static boolean localHost(String host) {
        if(host==null||!host.matches("(?i)(localhost|127\\.0\\.0\\.1)(:[0-9]{1,5})?"))return false;
        int colon=host.indexOf(':');
        return colon<0||(Integer.parseInt(host.substring(colon+1))>0&&Integer.parseInt(host.substring(colon+1))<=65535);
    }
    public static boolean json(String contentType) {
        return contentType!=null&&contentType.toLowerCase(Locale.ROOT).matches("application/json(?:\\s*;\\s*charset\\s*=\\s*(?:utf-8|\"utf-8\")\\s*)?");
    }
}
