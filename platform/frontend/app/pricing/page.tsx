import Nav from "@/components/Nav";
import Pricing from "@/components/Pricing";

export const metadata = { title: "Pricing · Proclaim" };

export default function PricingPage() {
  return (<><Nav /><div style={{ paddingTop: 24 }}><Pricing /></div></>);
}
