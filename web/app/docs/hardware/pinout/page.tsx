import { redirect } from "next/navigation";

// The pinout now lives on the single EMWaver Air hardware page.
export default function PinoutDocPage() {
  redirect("/docs/hardware");
}
