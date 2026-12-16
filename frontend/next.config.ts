import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Nobody may show the app inside their own page and trick users into clicking in it.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The board's old address, for bookmarks.
  redirects: async () => [{ source: "/dashboard", destination: "/applications", permanent: true }],
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  experimental: {
    // Server actions accept 1 MB by default. Resumes can be 4 MB (MAX_UPLOAD_BYTES in
    // src/lib/resumes/upload.ts), plus room for the form encoding around the file.
    serverActions: { bodySizeLimit: "4.4mb" },
  },
};

export default nextConfig;
