import { WahaClient } from "@codezap/waha";

export const waha = new WahaClient({
  baseUrl: process.env.WAHA_BASE_URL ?? "http://localhost:3000",
  apiKey: process.env.WAHA_API_KEY ?? "",
});
