/** @type {import('next').NextConfig} */
const renderApiHost = process.env.RENDER_API_HOST;
const resolvedApiUrl =
  process.env.NEXT_PUBLIC_API_URL ||
  (renderApiHost
    ? renderApiHost.startsWith('http')
      ? renderApiHost
      : `https://${renderApiHost}`
    : 'http://localhost:8000');

const nextConfig = {
  env: {
    NEXT_PUBLIC_API_URL: resolvedApiUrl,
  },
};

module.exports = nextConfig;
