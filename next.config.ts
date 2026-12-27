import type { NextConfig } from "next";

// Optional, exact HTTPS tunnel hostname (without protocol or path) for phone testing.
// Never allow every trycloudflare.com origin on a development server.
const httpsDevHost = process.env.KASSA_HTTPS_DEV_HOST?.trim();

// Sent with every page and API response from the web app.
const securityHeaders = [
  // Browsers must not guess a file's type from its contents.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // KASSA is never shown inside another site's frame (stops click-jacking).
  { key: "X-Frame-Options", value: "DENY" },
  // Other sites learn only our domain, never the page or its query string.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The camera is needed for barcode scanning; nothing else is.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  // A deliberately small policy that cannot break scripts or styles: no
  // framing, no plugins, and no <base> tag pointing links elsewhere.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
  // Production is HTTPS only. Not sent in development, where the site runs over plain HTTP.
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  output: "standalone",

  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },

  allowedDevOrigins: [
    "10.11.44.8",
    ...(httpsDevHost ? [httpsDevHost] : []),
  ],
};

export default nextConfig;