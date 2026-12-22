/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.WJBANK_CONTAINER_BUILD === "1" ? { output: "standalone" } : {}),
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {source:"/:path*",headers:[
        {key:"X-Content-Type-Options",value:"nosniff"},
        {key:"X-Frame-Options",value:"DENY"},
        {key:"Referrer-Policy",value:"no-referrer"},
        {key:"Permissions-Policy",value:"camera=(), microphone=(), geolocation=(), payment=(), usb=()"},
        {key:"Cross-Origin-Opener-Policy",value:"same-origin"},
        {key:"Cross-Origin-Resource-Policy",value:"same-origin"}
      ]},
      {source:"/api/banking/:path*",headers:[
        {key:"Cache-Control",value:"private, no-store"},
        {key:"Content-Security-Policy",value:"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"}
      ]}
    ];
  }
};
export default nextConfig;
