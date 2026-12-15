import { Skeleton } from "@/app/_shadcn/components/ui/skeleton";

/** Reuse for remote data only. Match the loaded element's height/width and grid;
 * keep static labels visible and set aria-busy on the containing region.
 * Button actions and auth loading keep their existing indicators. */
export function AdminDataSkeleton({ className }: { className: string }) {
  return <Skeleton aria-hidden="true" className={`motion-reduce:animate-none ${className}`} />;
}
