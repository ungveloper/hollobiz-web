import { SEO_CONFIG } from "@/app/_lib/seo-config";
import type { Metadata } from "next";

export const SITE_METADATA: Metadata = {
  title: {
    default: SEO_CONFIG.name,
    template: `%s | ${SEO_CONFIG.name}`,
  },
  description: SEO_CONFIG.description,
};
