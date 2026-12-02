const maps=new Set(['products','sales','rates','recurring','inventories','deletedRecurringExpenses']);
export function statePatch(before,after){
  const patch={set:{},remove:[],maps:{}};
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
    if(!Object.hasOwn(after,key)){patch.remove.push(key);continue;}
    if(JSON.stringify(before[key])===JSON.stringify(after[key]))continue;
    if(maps.has(key) && before[key] && after[key]){
      const set=Object.fromEntries(Object.entries(after[key]).filter(([id,value])=>JSON.stringify(before[key][id])!==JSON.stringify(value)));
      patch.maps[key]={set,remove:Object.keys(before[key]).filter(id=>!Object.hasOwn(after[key],id))};
    }else if(key==='ledger' && before.ledger.every((row,i)=>JSON.stringify(row)===JSON.stringify(after.ledger[i]))){
      patch.append=after.ledger.slice(before.ledger.length);
    }else patch.set[key]=after[key];
  }
  return patch;
}
export function applyPatch(state,patch){
  const result={...state,...patch.set};
  for(const key of patch.remove)delete result[key];
  for(const [key,change] of Object.entries(patch.maps)){
    result[key]={...state[key],...change.set};
    for(const id of change.remove)delete result[key][id];
  }
  if(patch.append)result.ledger=[...state.ledger,...patch.append];
  return result;
}
