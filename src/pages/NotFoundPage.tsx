import { Link } from "react-router-dom";
import { Button, Card } from "../components/ui";
import { Compass } from "lucide-react";

export function NotFoundPage() {
  return (
    <Card className="mx-auto max-w-lg p-10 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-500/20 text-violet-300">
        <Compass size={30} />
      </div>
      <h1 className="mt-4 text-3xl font-extrabold tracking-tight">Page not found</h1>
      <p className="mt-2 text-sm text-muted-foreground">The page you're looking for doesn't exist — but the markets are still open.</p>
      <Link to="/" className="mt-6 inline-block"><Button size="lg">Browse markets</Button></Link>
    </Card>
  );
}
