/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@clashforge/shared"],
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
