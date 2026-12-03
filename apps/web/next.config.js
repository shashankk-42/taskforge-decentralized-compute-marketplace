/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  experimental: {
    typedRoutes: true
  },
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];

    const localApiOrigin = process.env.TASKFORGE_API_PROXY || "http://localhost:4000";

    return [
      {
        source: "/api/v1/:path*",
        destination: `${localApiOrigin}/api/v1/:path*`
      }
    ];
  }
};

module.exports = nextConfig;
