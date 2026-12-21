/** Static export served by the FastAPI backend from the same origin. In `next dev`, /api is proxied to uvicorn on :8000. */
const dev = process.env.NODE_ENV === "development";
const nextConfig = {
  output: dev ? undefined : "export",
  images: { unoptimized: true },
  ...(dev ? { rewrites: async () => [{ source: "/api/:path*", destination: "http://127.0.0.1:8000/api/:path*" }] } : {}),
};
export default nextConfig;
