import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { name: "Автомойка", short_name: "Автомойка", start_url: "/", display: "standalone", background_color: "#b7c9fb", theme_color: "#b7c9fb", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }] };
}
