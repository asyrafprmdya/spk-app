import Dashboard from "@/components/Dashboard";
import Proof from "@/components/Proof";

export default function Home() {
  return <Dashboard proof={<Proof />} />;
}