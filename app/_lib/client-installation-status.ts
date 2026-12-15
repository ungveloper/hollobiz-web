export type InstallationVerification = {clientId:string;billing:boolean;knowledge:boolean;budgetManager:boolean;model:boolean;supabaseConfigured:boolean;checkedAt:string};
export type InstallationRecord = {component:string;state:string;schema_version:number};
export const installationLabels:Record<string,string> = {pending:"대기",prepared:"준비",applied:"적용",verified:"검증 완료",failed:"오류"};
export function installationBadge(record:InstallationRecord, check:InstallationVerification|null|undefined) {
  const installed = installationLabels[record.state] ?? record.state;
  const result = record.component === "billing" ? check?.billing : record.component === "knowledge" ? check?.knowledge : undefined;
  const variant = result === true ? "default" : result === false ? "destructive" : record.state === "failed" ? "destructive" : record.state === "applied" || record.state === "verified" ? "default" : record.state === "prepared" ? "secondary" : "outline";
  return {label:result === true ? "연결 확인" : result === false ? "검사 실패" : installed, variant, installed} as const;
}
