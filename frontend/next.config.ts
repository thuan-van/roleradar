import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Server actions accept 1 MB by default. Resumes can be 4 MB (MAX_UPLOAD_BYTES in
    // src/lib/resumes/upload.ts), plus room for the form encoding around the file.
    serverActions: { bodySizeLimit: "4.4mb" },
  },
};

export default nextConfig;
