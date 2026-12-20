import type { OrganizationUsage } from "@/data/console-preview";
import type { ConsoleProduct } from "@/data/console-products";

/** The usage rows whose path belongs to the product. */
export function productUsage(
  product: ConsoleProduct,
  usage: OrganizationUsage
) {
  const rows = usage.by_endpoint.filter((row) =>
    product.usagePrefixes.some((prefix) => row.path.startsWith(prefix))
  );
  return {
    calls: rows.reduce((sum, row) => sum + row.calls, 0),
    errors: rows.reduce((sum, row) => sum + row.errors, 0),
    p90LatencyMs: rows.length
      ? Math.max(...rows.map((row) => row.p90_latency_ms))
      : null,
  };
}
