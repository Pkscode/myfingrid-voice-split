// A server-issued provisional ID records a share without granting that account group access.
// Directory membership stays accepted-only; ledger arithmetic needs both kinds of participant.
export function expenseGroup(group){
  const profiles=new Set(group.members.map(p=>p.profileId));
  const guests=(group.guests||[]).filter(p=>p.id&&!profiles.has(p.profileId));
  return guests.length?{...group,members:[...group.members,...guests.map(p=>({...p,pending:true}))]}:group;
}
