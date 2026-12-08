import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "LonTonVocab",
    short_name: "LonTonVocab",
    description: "Học từ vựng và phân tích Reading IELTS Academic cá nhân",
    start_url: "/",
    display: "standalone",
    background_color: "#0a092d",
    theme_color: "#0a092d",
    icons: [
      {
        src: "/icon-192.png?v=2",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512-maskable.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
