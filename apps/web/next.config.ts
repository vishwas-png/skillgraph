// next.config.ts — "standalone" output copies only the files the server needs into
// .next/standalone, so the Stage 5 Docker image stays small.
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false, // don't advertise the framework in every response
};

export default config;
