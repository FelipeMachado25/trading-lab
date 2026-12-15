import type { NextConfig } from "next";

// In local development the Python API runs apart (uvicorn on PY_DEV_URL); on Vercel it is a
// Python function under /api/py, routed by vercel.json.
const nextConfig: NextConfig = {
  devIndicators: false,
  async rewrites() {
    const py = process.env.PY_DEV_URL;
    return py ? [{ source: "/api/py/:path*", destination: `${py}/api/py/:path*` }] : [];
  },
};

export default nextConfig;
