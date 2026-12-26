import { cronRoute } from "@/lib/cron";
import { runDaily } from "@/lib/daily";

export const maxDuration = 300;
export const POST = (req: Request) => cronRoute(req, () => runDaily());
