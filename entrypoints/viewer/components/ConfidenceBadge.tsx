import type { ConfidenceLevel } from '@/src/types';
import { CONFIDENCE_LABEL } from '../listings';

export default function ConfidenceBadge({ level }: { level: ConfidenceLevel }) {
  return <span className={`conf conf-${level}`}>{CONFIDENCE_LABEL[level]}</span>;
}
