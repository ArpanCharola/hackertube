import { redirect } from "next/navigation";
import { SignIn } from "@/components/SignIn";
import { currentUser } from "@/lib/session.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · HackerTube" };

export default async function Page() {
  if (await currentUser()) redirect("/");
  return <SignIn />;
}
