import { requireVerifiedUser } from "@/lib/auth";
import { Welcome } from "./welcome";

export const metadata = { title: "Welcome to PaySplit" };

export default async function WelcomePage() {
  const user = await requireVerifiedUser("/welcome");
  const first = user.user_metadata?.first_name;
  return <Welcome firstName={typeof first === "string" ? first.trim() : ""} />;
}
