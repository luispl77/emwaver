import { redirect } from "next/navigation";

// The pinout is not published for the current board; the hardware page says so.
export default function PinoutDocPage() {
  redirect("/docs/hardware");
}
