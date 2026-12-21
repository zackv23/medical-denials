import Link from "next/link";
import Nav from "@/components/Nav";
export default function NotFound() {
  return (<><Nav /><div className="wrap hero"><h1 className="metal">404</h1><p className="lead">That page does not exist.</p><Link href="/" className="btn">Home</Link></div></>);
}
