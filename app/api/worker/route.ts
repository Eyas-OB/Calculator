import { cronRoute } from "@/lib/cron";
import { runWorker } from "@/lib/worker";

export const maxDuration = 300;
export const POST = (req: Request) => cronRoute(req, () => runWorker());
