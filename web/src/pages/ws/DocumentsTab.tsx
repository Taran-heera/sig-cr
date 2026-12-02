import { FileStack } from "lucide-react";
import { api, type NegDetail } from "../../lib/api";
import { useAsync } from "../../lib/hooks";
import { DocCard } from "../../components/DocCard";
import { Card, Empty, ErrorState, Skeleton } from "../../components/ui";

export default function DocumentsTab({ n }: { n: NegDetail }) {
  const { data, error, reload } = useAsync(() => api.negDocuments(n.code), [n.code]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Skeleton h={300} style={{ borderRadius: 13 }} />;
  if (!data.length) return <Card><Empty icon={<FileStack />} title="No documents received">Upload the counterparty's draft to start.</Empty></Card>;
  return <div className="stack" style={{ gap: 8 }}>{data.map((d) => <DocCard key={d.id} d={d} />)}</div>;
}
