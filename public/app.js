(() => {
const cfg=window.APP_CONFIG||{};
const sb=window.supabase?.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
const $=id=>document.getElementById(id);
const EMP_TABLE='sewon_employees', CAL_TABLE='sewon_calendar_events', CONTRACT_TABLE='sewon_contract_history', BIRTHDAY_TABLE='sewon_birthday_checks', PHOTO_BUCKET='sewon-employee-photos';
let calendarStartPrev='';
let employees=[], calendarEvents=[], contractHistory=[], birthdayChecks=[], contractRowsByEmployee=new Map(), currentTab='대시보드', currentCompany='전체', docColumnsReady=true, importPlan=null, currentEmployee=null, currentCalendarEvent=null, deferredPrompt=null, calendarTypeFilter='전체', calendarMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1), calendarLoadError='', birthdayCheckError='', calendarRealtime=null;
const fields={site:'site',name:'name',gender:'gender',department:'department',hourly_wage:'hourlyWage',visa:'visa',resident_no:'residentNo',phone:'phone',address:'address',hire_date:'hireDate',handover_date:'handoverDate',termination_date:'terminationDate',bank:'bank',account_no:'accountNo',account_holder:'accountHolder',severance_settlement_date:'severanceDate',annual_leave_settlement_date:'annualLeaveSettlementDate',annual_leave_carryover_days:'annualLeaveCarryoverInput',notes:'notes',work_history:'workHistory',interview_route:'interviewRoute',locker_room:'lockerRoom',dormitory_address:'dormAddress',dormitory_entry_date:'dormEntryDate'}; // v057: 기숙사 주소·입실일
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function today(){return new Date(new Date().toDateString())}
function parseDate(s){if(!s)return null; const d=new Date(s+'T00:00:00'); return isNaN(d)?null:d}
function daysUntil(s){const d=parseDate(s);if(!d)return null;return Math.ceil((d-today())/86400000)}
function isExitScheduled(e){const d=daysUntil(e.termination_date);return !!e.termination_date&&d!==null&&d>0}
function isTerminated(e){
  const d=daysUntil(e.termination_date);
  if(e.termination_date&&d!==null)return d<=0;
  return e.employment_status==='퇴사';
}
function isExpiring(e){const d=currentContractInfo(e).days;return !isTerminated(e)&&d!==null&&d<=7}
// v079: 근로계약서 미작성(계약 기록 없음 또는 현재 차수 작성일 없음) 재직자도 근로계약 만료 목록에
function contractUnwritten(e){return !isTerminated(e)&&!contractDocStatus(e).ok}
function inExpiryList(e){return isExpiring(e)||contractUnwritten(e)}
const UNWRITTEN_BADGE='<span class="b no">계약서 미작성</span>';
// v120: 계약서 미작성은 '남은 날' 대신 이전 계약 만료일부터 며칠 지났는지 (이전 계약 없으면 계약 시작일·입사일)
function unwrittenSince(e){
  const c=currentContractInfo(e),rows=employeeContractRows(e.id),todayKey=localDateKey(new Date());
  let base=null,kind='만료';
  if(c.row&&c.row.contract_end_date<todayKey)base=c.row.contract_end_date;
  else if(c.row){const prev=rows.filter(r=>r!==c.row&&r.contract_end_date<=(c.row.contract_start_date||c.row.contract_end_date)).sort((a,b)=>String(b.contract_end_date).localeCompare(String(a.contract_end_date)))[0];
    if(prev)base=prev.contract_end_date;else{base=c.row.contract_start_date||e.hire_date||null;kind='시작'}}
  else{base=e.hire_date||null;kind='입사'}
  const d=daysUntil(base);
  return {base,kind,days:d===null?null:-d};
}
function unwrittenPill(e,long){const u=unwrittenSince(e);if(u.days===null)return '';const t=u.kind==='만료'?'이전 계약 만료일':u.kind==='시작'?'계약 시작일':'입사일';
  if(u.kind!=='만료')return u.days>=0?`<span class="b gy" title="이전 계약이 없어 ${t} ${esc(u.base)}부터 셈">${u.kind} 후 ${u.days}일</span>`:''; // 첫 계약은 만료일이 없어서 회색
  return `<span class="b ${u.days>0?'no':'gy'}" title="${t} ${esc(u.base)}부터">${u.days>0?u.days+'일 지남':u.days===0?'오늘 만료':Math.abs(u.days)+'일 남음'}</span>`+(long?` <small>만료일 ${esc(u.base)}</small>`:'')}
// v171: 직원 목록 근로계약 칸도 계약서 미작성이면 남은 날(회색) 대신 빨강 '미작성' + 이전 계약 만료일부터 지난 날
function listUnwrittenCell(e,c){const q=c.row?.sequence_no;return `${q?esc(q)+'차 ':''}<span class="b no" title="근로계약서 작성일이 없습니다">미작성</span> ${unwrittenPill(e)}`}
function unwrittenSortKey(e){const u=unwrittenSince(e);return u.days===null?-1e9:u.kind==='만료'?u.days+1e6:u.days}
function fmtDate(s){return s||'-'}

function tenureLabel(hireDate){
  const start=parseDate(hireDate);
  const end=today();
  if(!start)return '근속 -';
  if(start>end){
    const d=Math.max(0,Math.ceil((start-end)/86400000));
    return `입사 D-${d}`;
  }
  let y=end.getFullYear()-start.getFullYear();
  let m=end.getMonth()-start.getMonth();
  let d=end.getDate()-start.getDate();
  if(d<0){
    m-=1;
    d+=new Date(end.getFullYear(),end.getMonth(),0).getDate();
  }
  if(m<0){y-=1;m+=12}
  const parts=[];
  if(y>0)parts.push(`${y}년`);
  parts.push(`${m}개월`,`${d}일`);
  return `근속 ${parts.join(' ')}`;
}
function employeeContractRows(employeeId){
  return (contractRowsByEmployee.get(String(employeeId))||[])
    .filter(r=>r&&r.contract_end_date)
    .sort((a,b)=>String(a.contract_start_date||'').localeCompare(String(b.contract_start_date||'')));
}
function currentContractInfo(e){
  const rows=employeeContractRows(e.id);
  const todayKey=localDateKey(new Date());
  let chosen=null;

  const active=rows.filter(r=>
    (!r.contract_start_date||r.contract_start_date<=todayKey) &&
    r.contract_end_date>=todayKey
  ).sort((a,b)=>String(b.contract_start_date||'').localeCompare(String(a.contract_start_date||'')));
  if(active.length)chosen=active[0];

  if(!chosen){
    const future=rows.filter(r=>(r.contract_start_date||r.contract_end_date)>todayKey)
      .sort((a,b)=>String(a.contract_start_date||a.contract_end_date).localeCompare(String(b.contract_start_date||b.contract_end_date)));
    if(future.length)chosen=future[0];
  }
  if(!chosen&&rows.length){
    chosen=[...rows].sort((a,b)=>String(b.contract_end_date).localeCompare(String(a.contract_end_date)))[0];
  }

  // v281: 다음 차수 계약서를 이미 작성했으면(실제 작성일 있음) 만료일·남은 날은 새 계약 기준
  const cover=chosen?writtenNextContract(e.id,chosen):null;
  const noEnd=!!cover&&!cover.contract_end_date; // 새 계약은 썼는데 종료일을 안 넣음
  const end=noEnd?null:cover?.contract_end_date||e.contract_end_date||null;
  const seq=cover?.sequence_no||null;
  const days=daysUntil(end);
  // row = 작성 여부를 볼 차수. 지금 차수가 미작성이면 다음 차수를 썼어도 '미작성' 표시는 그대로
  return {end,seq,days,noEnd,row:chosen?.actual_write_date?cover:chosen};
}
// v281: 지금 차수 바로 다음부터 이어서 작성된 마지막 차수 (중간에 미작성이 있으면 거기서 멈춤, 없으면 지금 차수 그대로)
function writtenNextContract(employeeId,cur){
  const n=r=>Number(r.sequence_no)||0;let c=cur;
  const next=(contractRowsByEmployee.get(String(employeeId))||[]).filter(r=>n(r)>n(cur)).sort((a,b)=>n(a)-n(b));
  for(const r of next){
    if(!r.actual_write_date)break;
    if(r.contract_end_date&&c.contract_end_date&&r.contract_end_date<=c.contract_end_date)continue;
    c=r;if(!r.contract_end_date)break;
  }
  return c;
}
function contractCountdownLabel(e){
  const info=currentContractInfo(e);
  const prefix=info.seq?`${info.seq}차 계약`:'계약';
  if(info.noEnd)return `${prefix} · 종료일 미입력`;
  if(info.days===null)return '계약일 없음';
  if(info.days<0)return `${prefix} · ${Math.abs(info.days)}일 지남`;
  if(info.days===0)return `${prefix} · 오늘 만료`;
  return `${prefix} · ${info.days}일 남음`;
}


function addYearsSafe(date,years){
  const d=new Date(date.getFullYear()+years,date.getMonth(),date.getDate());
  if(d.getMonth()!==date.getMonth())return new Date(date.getFullYear()+years,date.getMonth()+1,0);
  return d;
}
const ANNUAL_LEAVE_MIN_WAGE={2023:9620,2024:9860,2025:10030,2026:10320};
function minWageForYear(year){return ANNUAL_LEAVE_MIN_WAGE[Number(year)]||null}

function contractRowsForLeave(e){
  const id=String(e?.id||'');
  if(currentEmployee&&String(currentEmployee.id||'')===id&&Array.isArray(contractHistory)&&contractHistory.length){
    return contractHistory.filter(r=>r?.contract_start_date).map(r=>({...r}));
  }
  return employeeContractRows(id).filter(r=>r?.contract_start_date).map(r=>({...r}));
}
function recontractStartForEmployee(e,asOf=today()){
  const hireKey=e?.hire_date||$('hireDate')?.value||'';
  if(!isoParts(hireKey))return null;
  const firstAnniversary=addYearsISO(hireKey,1);
  const asOfKey=localDateKey(asOf);
  const starts=contractRowsForLeave(e)
    .map(r=>r.contract_start_date)
    .filter(Boolean)
    .filter(s=>s>=firstAnniversary&&s<=asOfKey)
    .sort();
  if(!starts.length)return null;
  let start=starts.at(-1);
  // If a later renewal row has not been entered yet, keep the same renewal month/day cycle.
  while(addYearsISO(start,1)&&addYearsISO(start,1)<=asOfKey)start=addYearsISO(start,1);
  return start;
}
function previousRecontractStartForEmployee(e,currentStartKey){
  const hireKey=e?.hire_date||'';
  if(!isoParts(hireKey)||!isoParts(currentStartKey))return null;
  const firstAnniversary=addYearsISO(hireKey,1);
  const starts=contractRowsForLeave(e)
    .map(r=>r.contract_start_date)
    .filter(Boolean)
    .filter(s=>s>=firstAnniversary&&s<currentStartKey)
    .sort();
  if(starts.length)return starts.at(-1);
  const fallback=addYearsISO(currentStartKey,-1);
  return fallback&&fallback>=hireKey?fallback:hireKey;
}

// 입사 1년 미만 월차: 입사일 기준 한 달(예 10/15~11/14)에 공유달력 '결근'이 있으면 그 달은 안 생김. 지각·조퇴·연차는 출근으로 봄 (사용자 12-22)
// 직원을 안 고르고 제목에 이름만 적은 예전 결근은 같은 회사에서 이름이 한 명뿐일 때 그 사람 것으로 봄
function absenceEventEmployeeIds(ev){
  if(ev.employee_id)return [String(ev.employee_id)];
  const title=String(ev.title||'').replace(/\s/g,''),nameOf=x=>String(x.name||'').replace(/\s/g,'');
  const hit=employees.filter(x=>nameOf(x).length>1&&title.includes(nameOf(x))&&(!ev.site||ev.site==='전체'||siteOf(x)===ev.site));
  return hit.filter(x=>!hit.some(y=>y!==x&&nameOf(y).includes(nameOf(x)))).map(x=>String(x.id));
}
function absenceDaysForEmployee(employeeId){
  const days=new Set();if(!employeeId)return days;
  calendarEvents.forEach(ev=>{
    if(ev.event_type!=='결근'||!ev.start_date||!absenceEventEmployeeIds(ev).includes(String(employeeId)))return;
    const a=parseDate(ev.start_date),b=parseDate(ev.end_date||ev.start_date);if(!a||!b)return;
    const all=[];for(const d=new Date(a);d<=b;d.setDate(d.getDate()+1))all.push([localDateKey(d),d.getDay()%6===0]);
    const week=all.filter(x=>!x[1]); // 여러 날 결근 사이에 낀 토·일은 빼고, 토·일에만 적은 결근은 그대로 셈
    (week.length?week:all).forEach(x=>days.add(x[0]));
  });
  return days;
}
function monthlyLeaveAccruals(e,hireKey,untilKey){
  const absent=[...absenceDaysForEmployee(e?.id)].sort(),earned=[],missed=[];
  for(let m=1;m<=11;m++){
    const date=addMonthsISO(hireKey,m),from=addMonthsISO(hireKey,m-1);
    if(!date||date>untilKey)break;
    const days=absent.filter(d=>d>=from&&d<date);
    if(days.length)missed.push({from,date,days});else earned.push(date);
  }
  return {earned,missed};
}
function annualLeaveBaseForEmployee(e,asOf=today()){
  const hire=parseDate(e?.hire_date||$('hireDate')?.value);
  if(!hire)return {autoGranted:0,schedule:[],periodStart:null,periodEnd:null,nextSettlement:null,serviceYears:0,periodBasis:'입사일'};
  const hireKey=localDateKey(hire);
  const asOfKey=localDateKey(asOf);
  if(asOf<hire){
    const next=addYearsSafe(hire,1);
    return {autoGranted:0,schedule:[],periodStart:hireKey,periodEnd:localDateKey(new Date(next.getFullYear(),next.getMonth(),next.getDate()-1)),nextSettlement:localDateKey(next),serviceYears:0,periodBasis:'입사일'};
  }
  let years=asOf.getFullYear()-hire.getFullYear();
  let anniversary=addYearsSafe(hire,years);
  if(anniversary>asOf){years-=1;anniversary=addYearsSafe(hire,years)}
  years=Math.max(0,years);
  let schedule=[];
  let periodStart=hire;
  let nextSettlement=addYearsSafe(hire,1);
  let autoGranted=0;
  let periodBasis='입사일',missed=[];
  if(years<1){
    const acc=monthlyLeaveAccruals(e,hireKey,asOfKey);
    missed=acc.missed;
    acc.earned.forEach(accrualDate=>{autoGranted+=1;schedule.push({date:accrualDate,year:Number(accrualDate.slice(0,4)),days:1})});
    periodStart=hire;
    nextSettlement=addYearsSafe(hire,1);
  }else{
    autoGranted=Math.min(25,15+Math.floor((years-1)/2));
    const recontractKey=recontractStartForEmployee(e,asOf);
    if(recontractKey){
      periodStart=parseDate(recontractKey);
      nextSettlement=addYearsSafe(periodStart,1);
      periodBasis='재계약시작일';
    }else{
      periodStart=addYearsSafe(hire,years);
      nextSettlement=addYearsSafe(hire,years+1);
    }
    const accrualKey=localDateKey(periodStart);
    schedule.push({date:accrualKey,year:periodStart.getFullYear(),days:autoGranted});
  }
  const periodStartKey=localDateKey(periodStart);
  const periodEndDate=new Date(nextSettlement.getFullYear(),nextSettlement.getMonth(),nextSettlement.getDate()-1);
  return {autoGranted,schedule,missed,periodStart:periodStartKey,periodEnd:localDateKey(periodEndDate),nextSettlement:localDateKey(nextSettlement),serviceYears:years,periodBasis};
}
function grantUnitsForAllowance(base,effectiveGranted,asOf=today()){
  const units=[];
  for(const b of base.schedule||[]){
    let left=Number(b.days||0);
    while(left>0){const part=Math.min(1,left);units.push({year:Number(b.year),days:part});left=Math.round((left-part)*100)/100}
  }
  let target=Math.max(0,Number(effectiveGranted||0));
  let total=units.reduce((s,u)=>s+u.days,0);
  while(total>target+0.0001&&units.length){
    const last=units[units.length-1];
    const remove=Math.min(last.days,total-target);
    last.days=Math.round((last.days-remove)*100)/100;
    total=Math.round((total-remove)*100)/100;
    if(last.days<=0.0001)units.pop();
  }
  const fallbackYear=base.schedule?.length?Number(base.schedule[base.schedule.length-1].year):asOf.getFullYear();
  while(total<target-0.0001){
    const add=Math.min(1,target-total);
    units.push({year:fallbackYear,days:Math.round(add*100)/100});
    total=Math.round((total+add)*100)/100;
  }
  return units;
}
function annualLeaveAllowance(base,granted,used,asOf=today(),extraUnits=[]){
  const units=[
    ...(extraUnits||[]).filter(u=>Number(u.days||0)>0).map(u=>({year:Number(u.year),days:Number(u.days)})),
    ...grantUnitsForAllowance(base,granted,asOf)
  ];
  let toUse=Math.max(0,Number(used||0));
  for(const u of units){
    if(toUse<=0)break;
    const usedHere=Math.min(u.days,toUse);
    u.days=Math.round((u.days-usedHere)*100)/100;
    toUse=Math.round((toUse-usedHere)*100)/100;
  }
  const breakdown={};
  const missing=new Set();
  let amount=0, payableDays=0;
  for(const u of units){
    if(u.days<=0)continue;
    payableDays+=u.days;
    const rate=minWageForYear(u.year);
    if(!rate){missing.add(u.year);continue}
    const value=u.days*8*rate;
    amount+=value;
    if(!breakdown[u.year])breakdown[u.year]={days:0,rate,amount:0};
    breakdown[u.year].days+=u.days;
    breakdown[u.year].amount+=value;
  }
  amount=Math.round(amount);
  payableDays=Math.round(payableDays*10)/10;
  return {amount,payableDays,breakdown,missingYears:[...missing].sort()};
}
function annualLeaveInfoForEmployee(e,asOf=today(),manualOverride=undefined,manualExtras=undefined){
  const base=annualLeaveBaseForEmployee(e,asOf);
  if(!base.periodStart){
    return {...base,granted:0,unused:0,carryover:0,extra:0,totalAvailable:0,used:0,remaining:0,allowance:annualLeaveAllowance(base,0,0,asOf)};
  }

  let granted=base.autoGranted;
  if(manualOverride!==undefined&&manualOverride!==null&&manualOverride!==''){
    const n=Number(manualOverride);if(Number.isFinite(n)&&n>=0)granted=n;
  }else if(e?.annual_leave_override_period_start===base.periodStart&&e?.annual_leave_granted_override!==null&&e?.annual_leave_granted_override!==undefined){
    const n=Number(e.annual_leave_granted_override);if(Number.isFinite(n)&&n>=0)granted=n;
  }

  const eligible=Number(base.serviceYears||0)>=1;
  let carryover=0;
  if(eligible){
    if(manualExtras&&manualExtras.carryover!==undefined){
      const c=Number(manualExtras.carryover);
      carryover=Number.isFinite(c)&&c>=0?c:0;
    }else{
      // 기존 버전에서 미사용/이월을 따로 입력했더라도 하나의 이월연차로 합산해 보존
      const legacyUnused=Number(e?.annual_leave_unused_days||0);
      const savedCarry=Number(e?.annual_leave_carryover_days||0);
      carryover=(Number.isFinite(legacyUnused)&&legacyUnused>0?legacyUnused:0)+(Number.isFinite(savedCarry)&&savedCarry>0?savedCarry:0);
    }
  }

  carryover=Math.round(carryover*10)/10;
  const unused=0;
  const extra=carryover;

  const employeeId=e?.id||$('empId')?.value||'';
  let used=0;
  if(employeeId){
    calendarEvents.forEach(ev=>{
      if(ev.event_type!=='연차')return;
      if(String(ev.employee_id||'')!==String(employeeId))return;
      if(!ev.start_date||ev.start_date<base.periodStart||ev.start_date>base.periodEnd)return;
      used+=Number(ev.leave_days||1)||0;
    });
  }

  used=Math.round(used*10)/10;
  granted=Math.round(Number(granted||0)*10)/10;
  const totalAvailable=Math.round((granted+extra)*10)/10;
  const remaining=Math.round((totalAvailable-used)*10)/10;

  // 미사용/이월 연차는 직전 정산기간 발생분으로 보고 최저시급 연도를 적용
  let extraYear=asOf.getFullYear();
  const prevStart=previousRecontractStartForEmployee(e,base.periodStart)||addYearsISO(base.periodStart,-1);
  if(prevStart&&isoParts(prevStart))extraYear=Number(prevStart.slice(0,4));
  const extraUnits=extra>0?[{year:extraYear,days:extra}]:[];
  const allowance=annualLeaveAllowance(base,granted,used,asOf,extraUnits);

  return {...base,granted,unused,carryover,extra,totalAvailable,used,remaining,allowance};
}
function annualLeaveInfoForPeriod(e,periodStartKey){
  if(!e?.hire_date||!periodStartKey)return null;
  const hire=parseDate(e.hire_date), periodStart=parseDate(periodStartKey);
  if(!hire||!periodStart)return null;
  const next=addYearsSafe(periodStart,1);
  const periodEnd=new Date(next.getFullYear(),next.getMonth(),next.getDate()-1);
  const periodEndKey=localDateKey(periodEnd);
  const years=Math.max(0,periodStart.getFullYear()-hire.getFullYear()-((periodStart.getMonth()<hire.getMonth()||(periodStart.getMonth()===hire.getMonth()&&periodStart.getDate()<hire.getDate()))?1:0));
  let granted=0;
  if(years<1)granted=monthlyLeaveAccruals(e,localDateKey(hire),periodEndKey).earned.length;
  else granted=Math.min(25,15+Math.floor((years-1)/2));
  let used=0;
  calendarEvents.forEach(ev=>{if(ev.event_type==='연차'&&String(ev.employee_id||'')===String(e.id||'')&&ev.start_date&&ev.start_date>=periodStartKey&&ev.start_date<=periodEndKey)used+=Number(ev.leave_days||1)||0});
  used=Math.round(used*10)/10; granted=Math.round(granted*10)/10;
  return {periodStart:periodStartKey,periodEnd:periodEndKey,granted,used,remaining:Math.round((granted-used)*10)/10};
}
function previousAnnualLeavePeriodInfo(e,current){
  if(!e?.hire_date||!current?.periodStart)return null;
  const cs=parseDate(current.periodStart), hire=parseDate(e.hire_date);
  if(!cs||!hire||cs<=hire)return null;
  const prevKey=previousRecontractStartForEmployee(e,current.periodStart);
  if(!prevKey)return null;
  return annualLeaveInfoForPeriod(e,prevKey);
}
function formatLeaveDays(v){
  const n=Number(v||0);
  return Number.isInteger(n)?`${n}일`:`${n.toFixed(1)}일`;
}
function formatWon(v){return `${Math.round(Number(v||0)).toLocaleString()}원`}
function allowanceBreakdownText(info){
  if(info.allowance.missingYears.length)return `최저시급 미등록 연도: ${info.allowance.missingYears.join(', ')}년`;
  const parts=Object.entries(info.allowance.breakdown).map(([year,b])=>`${year}년 ${formatLeaveDays(b.days)} × 8시간 × ${Number(b.rate).toLocaleString()}원`);
  return parts.length?parts.join(' + '):'잔여 연차가 없어 연차수당 0원';
}
let leaveAutoShown=null; // 화면에 보여 준 자동 계산값 (창을 연 뒤 달력이 늦게 불러와져도 손으로 고친 것으로 저장되지 않게)
function refreshAnnualLeaveSummary({autoSetSettlement=false,preserveGrantedInput=false,preserveExtraInput=false}={}){
  const e=currentEmployee
    ?{...currentEmployee,hire_date:$('hireDate').value||currentEmployee.hire_date,id:$('empId').value||currentEmployee.id}
    :{id:$('empId').value||'',hire_date:$('hireDate').value||null};

  const base=annualLeaveBaseForEmployee(e);
  const eligible=Number(base.serviceYears||0)>=1;
  show($('annualLeaveExtraFields'),eligible);

  if(!eligible){
    $('annualLeaveCarryoverInput').value='0';
  }else if(!preserveExtraInput){
    const legacyUnused=Number(e.annual_leave_unused_days||0);
    const savedCarry=Number(e.annual_leave_carryover_days||0);
    const combined=(Number.isFinite(legacyUnused)&&legacyUnused>0?legacyUnused:0)+(Number.isFinite(savedCarry)&&savedCarry>0?savedCarry:0);
    $('annualLeaveCarryoverInput').value=String(Math.round(combined*10)/10);
  }

  let override;
  if(preserveGrantedInput&&$('annualLeaveGrantedInput').value!=='')override=Number($('annualLeaveGrantedInput').value);

  const manualExtras={
    carryover:eligible?Number($('annualLeaveCarryoverInput').value||0):0
  };
  const info=annualLeaveInfoForEmployee(e,today(),override,manualExtras);

  if(!preserveGrantedInput)$('annualLeaveGrantedInput').value=String(info.granted);
  leaveAutoShown=base.autoGranted;
  $('annualLeaveAutoValue').textContent=`자동 계산 ${formatLeaveDays(base.autoGranted)}`;
  $('annualLeaveGranted').textContent=formatLeaveDays(info.granted);
  $('annualLeaveExtraTotal').textContent=formatLeaveDays(info.extra);
  $('annualLeaveTotalAvailable').textContent=formatLeaveDays(info.totalAvailable);
  $('annualLeaveUsed').textContent=formatLeaveDays(info.used);
  $('annualLeaveRemaining').textContent=formatLeaveDays(info.remaining);
  $('annualLeaveRemaining').classList.toggle('negative',info.remaining<0);
  $('annualLeaveAllowance').textContent=info.allowance.missingYears.length?'계산불가':formatWon(info.allowance.amount);

  if(autoSetSettlement&&info.nextSettlement)$('annualLeaveSettlementDate').value=info.nextSettlement;

  if(!e.hire_date){
    showMissedLeave({});
    $('annualLeaveNote').textContent='입사일을 입력하면 자동 계산됩니다.';
    $('annualLeaveAllowanceNote').textContent='1일 8시간 · 연차 발생연도 최저시급 기준';
    return;
  }

  const edited=Math.abs(Number(info.granted)-Number(base.autoGranted))>0.001?' · 발생일수 수동수정 적용':'';
  const extraNote=eligible?` · 이월 ${formatLeaveDays(info.carryover)}`:'';
  $('annualLeaveNote').textContent=`현재 연차기간 ${info.periodStart||'-'} ~ ${info.periodEnd||'-'} · ${info.periodBasis==='재계약시작일'?'재계약시작일 기준':'입사일 기준'} · 다음 정산 ${info.nextSettlement||'-'}${edited}${extraNote}`;
  showMissedLeave(base);
  $('annualLeaveAllowanceNote').textContent=`${allowanceBreakdownText(info)} = ${info.allowance.missingYears.length?'계산불가':formatWon(info.allowance.amount)} · 이월 연차는 직전 정산기간 발생분 기준`;
}
function missedLeaveText(base){
  const md=k=>`${Number(k.slice(5,7))}/${Number(k.slice(8,10))}`;
  return (base.missed||[]).length?`결근으로 안 생긴 연차 ${base.missed.length}일: ${base.missed.map(x=>`${md(x.from)}부터 한 달(${x.days.map(md).join('·')} 결근)`).join(', ')}`:'';
}
function showMissedLeave(base){ // 설명 글은 화면에서 숨겨져 있어서, 빠진 연차가 있을 때만 숫자 칸 아래에 한 줄로 보여 줌
  let el=$('annualLeaveMissed');
  if(!el){el=document.createElement('p');el.id='annualLeaveMissed';el.className='annual-leave-missed';$('annualLeaveRemaining').parentElement.parentElement.after(el)}
  el.textContent=missedLeaveText(base);show(el,!!el.textContent);
}
function autoGenerateAnnualLeave(){
  if(!$('hireDate').value){alert('입사일을 먼저 입력해주세요.');$('hireDate').focus();return}
  const e=currentEmployee?{...currentEmployee,hire_date:$('hireDate').value}:{hire_date:$('hireDate').value};
  const base=annualLeaveBaseForEmployee(e);
  $('annualLeaveGrantedInput').value=String(base.autoGranted);
  refreshAnnualLeaveSummary({autoSetSettlement:true,preserveGrantedInput:true});
}
function populateLeaveEmployeeSelect(selectedId=''){
  const select=$('calendarLeaveEmployee');
  // v080: 회사/현장을 고르면 그 회사 직원만 목록에 보임 (수정 중인 일정의 직원은 회사가 달라도 남김)
  const site=$('calendarEventSite').value;
  // v127: 퇴사자도 일정 시작일에 아직 다니던 사람(퇴사일 ≥ 시작일)이면 목록에 보임 — 퇴사 전 결근·연차를 넣으려고(사용자 12-01, 김용신 11/3·11/5 결근)
  const st=$('calendarEventStart')?.value||'',endOf=e=>String(e.termination_date||'').slice(0,10),
    inRange=e=>!isTerminated(e)||(st&&endOf(e)&&endOf(e)>=st);
  const active=employees.filter(e=>(inRange(e)||String(e.id)===String(selectedId))&&(!site||site==='전체'||siteOf(e)===site||String(e.id)===String(selectedId))).sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'ko'));
  select.innerHTML='<option value="">직원 선택</option>'+active.map(e=>`<option value="${esc(e.id)}">${esc(e.name)}${e.department?` · ${esc(e.department)}`:''}${isTerminated(e)&&endOf(e)?` (퇴사 ${esc(endOf(e).slice(5).replace('-','/'))})`:''}</option>`).join('');
  if(selectedId)select.value=String(selectedId);
}
// v082: 반차 = 연차 0.5일 차감. DB에는 가나안요청 연동과 같게 종류 '연차' + 사용일수 0.5 + 제목 'OOO 오전/오후 반차'로 저장
const HALF_LEAVE_TYPES=['오전 반차','오후 반차'];
const isHalfLeaveType=t=>HALF_LEAVE_TYPES.includes(t);
const isLeaveFormType=t=>t==='연차'||isHalfLeaveType(t);
function calendarFormTypeOf(ev){
  if(ev?.event_type==='연차'&&Number(ev.leave_days)===0.5){const m=String(ev.title||'').match(/(오전|오후)\s*반차/);return m?`${m[1]} 반차`:'오전 반차'}
  return ev?.event_type;
}
function updateCalendarLeaveFields(){
  const type=$('calendarEventType').value,half=isHalfLeaveType(type);
  const annual=isLeaveFormType(type);
  const days=$('calendarLeaveDays');
  if(half){days.value='0.5';days.readOnly=true}
  else if(days.readOnly){days.readOnly=false;days.value=String(leaveRangeDays($('calendarEventStart').value,$('calendarEventEnd').value))}
  const late=type==='지각/조퇴',absent=type==='결근'||late; // v125: 결근도 직원을 꼭 고름 (근태표에 무급으로 넣으려고) · v129: 지각/조퇴도 직원+시간
  show($('calendarLeaveEmployeeField'),annual||absent);show($('calendarLateField'),late);
  {const lb=$('calendarLeaveEmployeeField').firstChild;if(lb&&lb.nodeType===3)lb.textContent=late?'지각·조퇴한 직원 ':absent?'결근한 직원 ':'연차 대상 직원 '}
  show($('calendarLeaveDaysField'),annual);
  $('calendarLeaveEmployee').required=annual||absent;
  $('calendarLeaveDays').required=annual;
  if(annual){
    if(!$('calendarLeaveDays').value)$('calendarLeaveDays').value='1';
  }else{
    $('calendarLeaveEmployee').required=absent;
    $('calendarLeaveDays').required=false;
  }
}
// v129: 지각/조퇴 일정 = 직원 + 구분(지각·조퇴·외출) + 시간(0.5 단위). DB 칸을 안 늘리려고 제목에 「이름 지각 1.5시간」으로 저장하고 근태표에서 읽음(사용자 12-01)
const CAL_LATE_RE=/(지각|조퇴|외출)\s*(\d+(?:\.\d+)?)\s*시간/g,CAL_LATE_AUTO=/^\S+\s+(지각|조퇴|외출)\s*\d+(?:\.\d+)?\s*시간$|^\S+\s+지각\/조퇴$/;
function calLateTitle(name){return`${name} ${$('calendarLateKind').value||'지각'} ${$('calendarLateHours').value||'1'}시간`}
function calLateHours(title){let h=0,m;const re=new RegExp(CAL_LATE_RE.source,'g');while((m=re.exec(String(title||''))))h+=+m[2];return h}
function syncAnnualLeaveTitle(){
  const type=$('calendarEventType').value;
  if(!isLeaveFormType(type)&&type!=='결근'&&type!=='지각/조퇴')return;
  const id=$('calendarLeaveEmployee').value;
  const e=employees.find(x=>String(x.id)===String(id));
  if(!e)return;
  const title=$('calendarEventTitle').value.trim();
  if(type==='지각/조퇴'){const t=calLateTitle(e.name);if(!title||CAL_LATE_AUTO.test(title))$('calendarEventTitle').value=t;return}
  if(!title||/\s(연차|오전 반차|오후 반차|결근)$/.test(title))$('calendarEventTitle').value=`${e.name} ${type}`;
}

function show(el,on=true){el.classList.toggle('hidden',!on)}
function autoGrow(el){if(!el)return;el.style.height='42px';el.style.height=Math.max(42,el.scrollHeight)+'px'}
function resizeMemoFields(){autoGrow($('notes'));autoGrow($('workHistory'))}

function setNationality(type,{clearVisa=false}={}){
  const foreign=type==='foreign';
  $('nationalityLocal').checked=!foreign;
  $('nationalityForeign').checked=foreign;
  show($('visaField'),foreign);
  $('visa').required=false; // v207: 비자는 안 써도 저장
  if(!foreign&&clearVisa)$('visa').value='';
}

function updateHandoverVisibility(){
  const hire=$('hireDate')?.value||'';
  const hide=!!hire && hire>='2025-08-01';
  show($('handoverDateField'),!hide);
  if(hide)$('handoverDate').value='';
}

function nationalityLabel(e){return String(e?.visa||'').trim()?'외국인':'내국인'}


function localDateKey(d){
  const y=d.getFullYear();
  const m=String(d.getMonth()+1).padStart(2,'0');
  const day=String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}
function monthBounds(d){
  const start=new Date(d.getFullYear(),d.getMonth(),1);
  const end=new Date(d.getFullYear(),d.getMonth()+1,0);
  return {start:localDateKey(start),end:localDateKey(end)};
}
function formatMonthTitle(d){return `${d.getFullYear()}년 ${d.getMonth()+1}월`}

const koreanHolidayCache=new Map();
function cloneDate(d){return new Date(d.getFullYear(),d.getMonth(),d.getDate())}
function addDays(d,n){const x=cloneDate(d);x.setDate(x.getDate()+n);return x}
function lunarMonthDay(d){
  try{
    const parts=new Intl.DateTimeFormat('en-u-ca-chinese',{month:'numeric',day:'numeric'}).formatToParts(d);
    const monthRaw=parts.find(p=>p.type==='month')?.value||'';
    const dayRaw=parts.find(p=>p.type==='day')?.value||'';
    return {month:parseInt(monthRaw,10),day:parseInt(dayRaw,10),leap:/bis/i.test(monthRaw)};
  }catch(e){return null}
}
function findLunarDate(year,month,day){
  const start=new Date(year,0,1),end=new Date(year,11,31);
  for(let d=cloneDate(start);d<=end;d=addDays(d,1)){
    const p=lunarMonthDay(d);
    if(p&&!p.leap&&p.month===month&&p.day===day)return cloneDate(d);
  }
  return null;
}
function koreanHolidaysForYear(year){
  if(koreanHolidayCache.has(year))return koreanHolidayCache.get(year);
  const map=new Map();
  const namedDates=new Map();
  const add=(d,name)=>{
    if(!d||d.getFullYear()!==year)return;
    const key=localDateKey(d);
    if(!map.has(key))map.set(key,[]);
    if(!map.get(key).includes(name))map.get(key).push(name);
    if(!namedDates.has(name))namedDates.set(name,[]);
    if(!namedDates.get(name).includes(key))namedDates.get(name).push(key);
  };
  const fixed=(m,d,name)=>add(new Date(year,m-1,d),name);
  fixed(1,1,'신정');
  fixed(3,1,'삼일절');
  fixed(5,5,'어린이날');
  fixed(6,6,'현충일');
  fixed(8,15,'광복절');
  fixed(10,3,'개천절');
  fixed(10,9,'한글날');
  fixed(12,25,'성탄절');

  const seollal=findLunarDate(year,1,1);
  const seolDates=seollal?[addDays(seollal,-1),seollal,addDays(seollal,1)]:[];
  if(seolDates.length){add(seolDates[0],'설날 연휴');add(seolDates[1],'설날');add(seolDates[2],'설날 연휴')}
  const buddha=findLunarDate(year,4,8);if(buddha)add(buddha,'부처님오신날');
  const chuseok=findLunarDate(year,8,15);
  const chuDates=chuseok?[addDays(chuseok,-1),chuseok,addDays(chuseok,1)]:[];
  if(chuDates.length){add(chuDates[0],'추석 연휴');add(chuDates[1],'추석');add(chuDates[2],'추석 연휴')}

  // 전국 단위 선거일 중 법정 공휴일로 확정된 주요 일정
  if(year===2025)add(new Date(2025,5,3),'대통령선거');
  if(year===2026)add(new Date(2026,5,3),'지방선거');
  if(year===2028)add(new Date(2028,3,12),'국회의원선거');

  // 대체공휴일
  const original=new Map([...map].map(([k,v])=>[k,[...v]]));
  const isWeekend=key=>{const d=parseDate(key);return d&&(d.getDay()===0||d.getDay()===6)};
  const isSunday=key=>{const d=parseDate(key);return d&&d.getDay()===0};
  const nextWorkdayAfter=(date)=>{
    let d=addDays(date,1);
    for(let guard=0;guard<14;guard++,d=addDays(d,1)){
      const key=localDateKey(d);
      if(d.getDay()!==0&&d.getDay()!==6&&!map.has(key))return d;
    }
    return d;
  };
  const processed=new Set();
  const substituteSingles=['삼일절','어린이날','부처님오신날','광복절','개천절','한글날','성탄절'];
  substituteSingles.forEach(name=>{
    (namedDates.get(name)||[]).forEach(key=>{
      if(processed.has(key))return;
      const collision=(original.get(key)||[]).length>1;
      if(isWeekend(key)||collision){
        processed.add(key);
        add(nextWorkdayAfter(parseDate(key)),'대체공휴일');
      }
    });
  });
  const groupSubstitute=(dates)=>{
    if(!dates.length)return;
    const keys=dates.filter(d=>d&&d.getFullYear()===year).map(localDateKey);
    const trigger=keys.some(key=>isSunday(key)||(original.get(key)||[]).length>1);
    if(trigger){
      const last=dates[dates.length-1];
      add(nextWorkdayAfter(last),'대체공휴일');
    }
  };
  groupSubstitute(seolDates);
  groupSubstitute(chuDates);

  koreanHolidayCache.set(year,map);
  return map;
}
function koreanHolidayNames(dateKey){
  const year=Number(String(dateKey).slice(0,4));
  return koreanHolidaysForYear(year).get(dateKey)||[];
}

function eventTypeClass(type){
  return ({'연차':'annual','휴가':'vacation','결근':'absence','지각/조퇴':'earlyleave','퇴사':'exit','면접':'interview','입사':'hire','생일':'birthday','계약만료':'contract','기타':'other','특근':'overtime','조출':'overtime','잔업':'overtime'})[type]||'other'
}
function birthdayDisplayName(event){
  const title=String(event?.title||'').trim();
  return title.replace(/\s*생일\s*$/,'').trim()||title;
}
function autoTerminationEvents(){
  return employees.filter(e=>!!e.termination_date).map(e=>({
    id:`employee-exit-${e.id}-${e.termination_date}`,
    site:siteOf(e),
    event_type:'퇴사',
    title:`${e.name} 퇴사`,
    start_date:e.termination_date,
    end_date:e.termination_date,
    memo:e.department?`${e.department}`:'',
    source:'employee',
    employee_id:e.id,
    readonly:true
  }));
}
function autoHireEvents(){
  return employees.filter(e=>!!e.hire_date).map(e=>({
    id:`employee-hire-${e.id}-${e.hire_date}`,
    site:siteOf(e),
    event_type:'입사',
    title:`${e.name} 입사`,
    start_date:e.hire_date,
    end_date:e.hire_date,
    memo:e.department?`${e.department}`:'',
    source:'employee',
    employee_id:e.id,
    readonly:true
  }));
}
function residentBirthdayMMDD(value){
  const digits=String(value||'').replace(/\D/g,'');
  if(digits.length<6)return null;
  const mm=Number(digits.slice(2,4));
  const dd=Number(digits.slice(4,6));
  const probe=new Date(2000,mm-1,dd);
  if(!mm||!dd||probe.getMonth()!==mm-1||probe.getDate()!==dd)return null;
  return `${String(mm).padStart(2,'0')}-${String(dd).padStart(2,'0')}`;
}
function birthdayDateForYear(mmdd,year){
  if(!mmdd)return null;
  const [m,d]=mmdd.split('-').map(Number);
  const probe=new Date(year,m-1,d);
  if(probe.getFullYear()!==year||probe.getMonth()!==m-1||probe.getDate()!==d)return null;
  return localDateKey(probe);
}
function autoBirthdayEvents(){
  const year=calendarMonth.getFullYear();
  return employees.filter(e=>!isTerminated(e)).map(e=>{
    const mmdd=residentBirthdayMMDD(e.resident_no);
    const date=birthdayDateForYear(mmdd,year);
    if(!date)return null;
    return {
      id:`employee-birthday-${e.id}-${year}`,
      site:siteOf(e),
      event_type:'생일',
      title:`${e.name} 생일`,
      start_date:date,
      end_date:date,
      memo:e.department?`${e.department}`:'',
      source:'employee',
      employee_id:e.id,
      readonly:true
    };
  }).filter(Boolean);
}
function autoEmployeeCalendarEvents(){
  return [...autoTerminationEvents(),...autoHireEvents(),...autoBirthdayEvents()];
}
function allCalendarEvents(){
  return [...calendarEvents.map(e=>({...e,source:'calendar'})),...autoEmployeeCalendarEvents()];
}
function eventMatchesType(e){
  return calendarTypeFilter==='전체'||e.event_type===calendarTypeFilter;
}
function eventOccursOn(e,date){
  const end=e.end_date||e.start_date;
  if(end===e.start_date)return date===e.start_date;
  // v072: 연차는 시작~종료 사이 날짜에도 표시
  // v077: 휴가·결근 등 종류가 달라도 여러 날 일정은 사이 날짜에 모두 표시
  // v092: '기타'(예: 충주 기숙사 계약)는 시작일·종료일에만 표시
  if(e.event_type==='기타')return date===e.start_date||date===end;
  // v148: 결근이 3일 이상(시작~종료 달력 날짜 수)이면 시작일·종료일에만 표시, 2일 이하는 그대로
  if(e.event_type==='결근'){const a=isoParts(e.start_date),b=isoParts(end);if(a&&b&&Math.round((Date.UTC(b.y,b.m-1,b.d)-Date.UTC(a.y,a.m-1,a.d))/864e5)+1>=3)return date===e.start_date||date===end}
  return date>=e.start_date&&date<=end;
}
function monthCalendarEvents(){
  const b=monthBounds(calendarMonth);
  return allCalendarEvents().filter(e=>eventMatchesType(e)&&eventInCompany(e)&&e.start_date<=b.end&&(e.end_date||e.start_date)>=b.start)
    .sort((a,b)=>a.start_date.localeCompare(b.start_date)||(a.title||'').localeCompare(b.title||'','ko'));
}
async function loadCalendarEvents(silent=false){
  if(!sb)return;
  const {data,error}=await sb.from(CAL_TABLE).select('*').order('start_date',{ascending:true}).order('created_at',{ascending:true});
  if(error){
    calendarLoadError=error.message||'공유달력 데이터를 불러오지 못했습니다.';
    calendarEvents=[];
    if(!silent&&currentTab==='달력')renderCalendar();
    if(!silent&&currentTab==='연차현황')renderAnnualLeaveHistory();
    return;
  }
  calendarLoadError='';
  calendarEvents=data||[];
  if(currentTab==='대시보드')renderDashboard();
  if(currentTab==='달력')renderCalendar();
  if(currentTab==='연차현황')renderAnnualLeaveHistory();
}
function birthdayCheckKey(employeeId,year){return `${employeeId}:${year}`}
function birthdayIsChecked(employeeId,year){
  const key=birthdayCheckKey(employeeId,year);
  return birthdayChecks.some(x=>birthdayCheckKey(x.employee_id,Number(x.birthday_year))===key);
}
async function loadBirthdayChecks(silent=false){
  if(!sb)return;
  const {data,error}=await sb.from(BIRTHDAY_TABLE).select('*');
  if(error){
    birthdayCheckError=error.message||'생일 챙김 데이터를 불러오지 못했습니다.';
    birthdayChecks=[];
    if(!silent&&currentTab==='달력')renderCalendar();
    return;
  }
  birthdayCheckError='';
  birthdayChecks=data||[];
  if(currentTab==='달력')renderCalendar();
}
async function toggleBirthdayCheck(employeeId,year){
  if(!employeeId||!year)return;
  if(birthdayCheckError){
    alert('생일 챙김 기능용 Supabase SQL을 먼저 실행해주세요.');
    return;
  }
  const checked=birthdayIsChecked(employeeId,year);
  try{
    if(checked){
      const {error}=await sb.from(BIRTHDAY_TABLE).delete().eq('employee_id',employeeId).eq('birthday_year',year);
      if(error)throw error;
    }else{
      const {data:{user}}=await sb.auth.getUser();
      const payload={employee_id:employeeId,birthday_year:year,checked_at:new Date().toISOString(),checked_by:user?.id||null};
      const {error}=await sb.from(BIRTHDAY_TABLE).upsert(payload,{onConflict:'employee_id,birthday_year'});
      if(error)throw error;
    }
    await loadBirthdayChecks(true);
    renderCalendar();
  }catch(e){alert('생일 챙김 상태 저장 실패: '+e.message)}
}
function subscribeCalendar(){
  if(!sb||calendarRealtime)return;
  try{
    calendarRealtime=sb.channel('sewon-shared-calendar-events')
      .on('postgres_changes',{event:'*',schema:'public',table:CAL_TABLE},()=>loadCalendarEvents(true))
      .on('postgres_changes',{event:'*',schema:'public',table:BIRTHDAY_TABLE},()=>loadBirthdayChecks(true))
      .subscribe();
  }catch(e){console.warn('공유달력 실시간 연결 실패',e)}
}
function setCalendarMode(on){
  hideErpViews();
  show($('toolbarSection'),!on);
  show($('statsSection'),!on);
  show($('searchRow'),!on);
  show($('employeeSection'),!on);
  show($('calendarView'),on);
  show($('annualLeaveHistoryView'),false);
  show($('addBtn'),!on);
}
function setAnnualLeaveHistoryMode(on){
  hideErpViews();
  show($('toolbarSection'),!on);
  show($('statsSection'),!on);
  show($('searchRow'),!on);
  show($('employeeSection'),!on);
  show($('calendarView'),false);
  show($('annualLeaveHistoryView'),on);
  show($('addBtn'),!on);
}
function renderCalendar(){
  if(currentTab!=='달력')return;
  setCalendarMode(true);
  $('calendarTypeFilter').value=calendarTypeFilter;
  $('calendarMonthTitle').textContent=formatMonthTitle(calendarMonth);

  const setupMessages=[];
  if(calendarLoadError)setupMessages.push('공유달력 DB 설정이 필요합니다.');
  if(birthdayCheckError)setupMessages.push('생일 챙김 기능용 Supabase SQL 설정이 필요합니다.');
  if(setupMessages.length){
    $('calendarSetupNotice').textContent=setupMessages.join(' ');
    show($('calendarSetupNotice'));
  }else show($('calendarSetupNotice'),false);

  const events=monthCalendarEvents();
  const listEvents=events.filter(e=>e.event_type!=='생일');
  $('calendarCount').textContent=`${listEvents.length}건`;
  const first=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth(),1);
  const days=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,0).getDate();
  const cells=[];
  for(let i=0;i<first.getDay();i++)cells.push('<div class="calendar-day outside"></div>');
  const todayKey=localDateKey(new Date());
  for(let day=1;day<=days;day++){
    const dayDate=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth(),day);
    const date=localDateKey(dayDate);
    const holidayNames=koreanHolidayNames(date);
    const isSunday=dayDate.getDay()===0;
    const isSaturday=dayDate.getDay()===6;
    const dayEvents=events.filter(e=>eventOccursOn(e,date));
    const birthdayEvents=dayEvents.filter(e=>e.event_type==='생일');
    const normalEvents=dayEvents.filter(e=>e.event_type!=='생일');
    const birthdayInline=birthdayEvents.map(e=>{
      const name=birthdayDisplayName(e);
      const year=calendarMonth.getFullYear();
      const checked=birthdayIsChecked(e.employee_id,year);
      return `<div class="calendar-birthday-card${checked?' checked':''}">
        <button type="button" class="calendar-birthday-inline" data-calendar-source="${e.source}" data-calendar-id="${esc(e.id)}" title="${esc(e.title)}"><span class="birthday-cake">🎂</span><span class="birthday-name">${esc(name)}</span></button>
        <button type="button" class="birthday-check-toggle ${checked?'done':'pending'}" data-birthday-check="${esc(e.employee_id)}" data-birthday-year="${year}" aria-pressed="${checked?'true':'false'}">${checked?'✓ 챙김':'미챙김'}</button>
      </div>`;
    }).join('');
    const visible=normalEvents.map(e=>{
      const isRange=e.end_date&&e.end_date!==e.start_date;
      const isEnd=isRange&&date===e.end_date;
      const label=isEnd?`${e.title} 종료`:e.title;
      const tooltip=isRange?`${e.title} ${e.start_date} ~ ${e.end_date}`:e.title;
      const singleLine=true;
      const labelHtml=`<span class="calendar-singleline-text">${esc(label)}</span>`;
      return `<button type="button" class="calendar-chip ${eventTypeClass(e.event_type)} single-line" data-calendar-source="${e.source}" data-calendar-id="${esc(e.id)}" title="${esc(tooltip)}">${labelHtml}</button>`;
    }).join('');
    const holidayHtml=holidayNames.length?`<div class="calendar-holiday-name" title="${esc(holidayNames.join(' · '))}">${esc(holidayNames.join(' · '))}</div>`:'';
    const dayClasses=[date===todayKey?'today':'',isSunday?'sunday':'',isSaturday?'saturday':'',holidayNames.length?'public-holiday':''].filter(Boolean).join(' ');
    cells.push(`<div class="calendar-day${dayClasses?' '+dayClasses:''}" data-calendar-date="${date}"><div class="calendar-day-top"><div class="calendar-day-number">${day}</div></div>${holidayHtml}<div class="calendar-day-events">${birthdayInline}${visible}</div></div>`);
  }
  $('calendarGrid').innerHTML=cells.join('');

  if(!listEvents.length){
    $('calendarList').innerHTML='<div class="empty">이 달에 등록된 일정이 없습니다.</div>';
  }else{
    $('calendarList').innerHTML=listEvents.map(e=>{
      const range=e.end_date&&e.end_date!==e.start_date?`${e.start_date} ~ ${e.end_date}`:e.start_date;
      const memo=e.memo?`<p>${esc(e.memo)}</p>`:'';
      const auto=e.source==='employee'?'<span class="calendar-auto-badge">자동</span>':'';
      return `<button type="button" class="calendar-list-item" data-calendar-source="${e.source}" data-calendar-id="${esc(e.id)}">
        <div class="calendar-list-date">${esc(range)}</div>
        <div class="calendar-list-main">
          <div><span class="calendar-type ${eventTypeClass(e.event_type)}">${esc(e.event_type)}</span><span class="calendar-site">${esc(e.site||'전체')}</span>${auto}</div>
          <strong>${esc(e.title)}</strong>${memo}
        </div>
      </button>`;
    }).join('');
  }

  document.querySelectorAll('[data-calendar-date]').forEach(cell=>cell.addEventListener('click',e=>{
    if(e.target.closest('[data-calendar-id],[data-birthday-check]'))return;
    openCalendarEventModal(null,cell.dataset.calendarDate);
  }));
  document.querySelectorAll('[data-birthday-check]').forEach(el=>el.addEventListener('click',async e=>{
    e.stopPropagation();
    await toggleBirthdayCheck(el.dataset.birthdayCheck,Number(el.dataset.birthdayYear));
  }));
  document.querySelectorAll('[data-calendar-id]').forEach(el=>el.addEventListener('click',e=>{
    e.stopPropagation();
    openCalendarEntry(el.dataset.calendarSource,el.dataset.calendarId);
  }));
}
function openCalendarEntry(source,id){
  if(source==='employee'){
    const auto=autoEmployeeCalendarEvents().find(e=>e.id===id);
    if(auto?.employee_id)openEdit(auto.employee_id);
    return;
  }
  openCalendarEventModal(id);
}
function openCalendarEventModal(id=null,date=null){
  currentCalendarEvent=id?calendarEvents.find(e=>String(e.id)===String(id)):null;
  $('calendarEventForm').reset();
  $('calendarEventId').value=currentCalendarEvent?.id||'';
  $('calendarEventModalTitle').textContent=currentCalendarEvent?'일정 수정':'일정 등록';
  $('calendarEventSite').value=currentCalendarEvent?.site||(currentCompany!=='전체'&&!companyPick.length?currentCompany:'세원');
  $('calendarEventType').value=calendarFormTypeOf(currentCalendarEvent)||((calendarTypeFilter!=='전체'&&calendarTypeFilter!=='생일')?calendarTypeFilter:'연차');
  $('calendarEventTitle').value=currentCalendarEvent?.title||'';
  $('calendarEventStart').value=currentCalendarEvent?.start_date||date||localDateKey(new Date());
  // v080: 종료일 기본값 = 시작일(선택한 날짜)
  $('calendarEventEnd').value=currentCalendarEvent?.end_date||$('calendarEventStart').value;
  calendarStartPrev=$('calendarEventStart').value;
  $('calendarEventMemo').value=currentCalendarEvent?.memo||'';
  populateLeaveEmployeeSelect(currentCalendarEvent?.employee_id||'');
  $('calendarLeaveDays').readOnly=false;
  $('calendarLeaveDays').value=String(currentCalendarEvent?.leave_days||1);
  {const m=new RegExp(CAL_LATE_RE.source).exec(String(currentCalendarEvent?.title||''));$('calendarLateKind').value=m?m[1]:'지각';$('calendarLateHours').value=m?String(+m[2]):'1'}
  updateCalendarLeaveFields();
  show($('calendarEventDelete'),!!currentCalendarEvent);
  show($('calendarEventModal'));
  const card=$('calendarEventModal').querySelector('.modal-card');
  if(card)card.scrollTop=0;
}
function closeCalendarEventModal(){
  show($('calendarEventModal'),false);
  currentCalendarEvent=null;
}
async function saveCalendarEvent(ev){
  ev.preventDefault();
  const start=$('calendarEventStart').value;
  const formType=$('calendarEventType').value,half=isHalfLeaveType(formType);
  const end=half?start:($('calendarEventEnd').value||null);
  if(end&&end<start){alert('종료일은 시작일보다 빠를 수 없습니다.');return}
  const obj={
    site:$('calendarEventSite').value,
    event_type:half?'연차':formType,
    title:$('calendarEventTitle').value.trim(),
    start_date:start,
    end_date:end,
    memo:$('calendarEventMemo').value.trim()||null,
    updated_at:new Date().toISOString()
  };
  if(obj.event_type==='연차'){
    const employeeId=$('calendarLeaveEmployee').value;
    let leaveDays=half?0.5:Number($('calendarLeaveDays').value||1);
    if(!employeeId){alert('연차 대상 직원을 선택해주세요.');return}
    if(!leaveDays||leaveDays<=0){alert('연차 사용일수를 확인해주세요.');return}
    // v093: 기간보다 적게 적혀 있으면 [확인]=평일 수로 고쳐서 저장, [취소]=적은 그대로 저장 (예전엔 확인이 '그대로 저장'이라 1일로 저장되는 일이 있었음)
    if(!half){const rd=leaveRangeDays(start,end);if(rd>1&&leaveDays<rd&&confirm(`${start} ~ ${end}는 평일 ${rd}일인데 사용일수가 ${leaveDays}일로 되어 있어요.\n\n[확인] ${rd}일로 고쳐서 저장\n[취소] ${leaveDays}일 그대로 저장`)){leaveDays=rd;$('calendarLeaveDays').value=String(rd)}}
    obj.employee_id=employeeId;
    obj.leave_days=leaveDays;
    const selectedEmployee=employees.find(e=>String(e.id)===String(employeeId));
    if(selectedEmployee&&!obj.title)obj.title=`${selectedEmployee.name} ${half?formType:'연차'}`;
  }else if(obj.event_type==='결근'){
    const employeeId=$('calendarLeaveEmployee').value;
    if(!employeeId){alert('결근한 직원을 선택해주세요. (근태표에 무급으로 넣을 때 씁니다)');return}
    obj.employee_id=employeeId;obj.leave_days=null;
    const se=employees.find(e=>String(e.id)===String(employeeId));if(se&&!obj.title)obj.title=`${se.name} 결근`;
  }else if(obj.event_type==='지각/조퇴'){
    const employeeId=$('calendarLeaveEmployee').value;
    if(!employeeId){alert('지각·조퇴한 직원을 선택해주세요. (근태표 지각·조퇴 시간에 넣을 때 씁니다)');return}
    obj.employee_id=employeeId;obj.leave_days=null;
    const se=employees.find(e=>String(e.id)===String(employeeId)),auto=se?calLateTitle(se.name):'';
    if(!obj.title||CAL_LATE_AUTO.test(obj.title))obj.title=auto;else if(!calLateHours(obj.title))obj.title+=` (${$('calendarLateKind').value} ${$('calendarLateHours').value}시간)`;
  }else{
    obj.employee_id=null;
    obj.leave_days=null;
  }
  if(!obj.title){alert('일정명을 입력해주세요.');return}
  try{
    if(currentCalendarEvent){
      const {error}=await sb.from(CAL_TABLE).update(obj).eq('id',currentCalendarEvent.id);
      if(error)throw error;
    }else{
      const {data:{user}}=await sb.auth.getUser();
      obj.created_by=user?.id||null;
      const {error}=await sb.from(CAL_TABLE).insert(obj);
      if(error)throw error;
    }
    closeCalendarEventModal();
    await loadCalendarEvents(true);
    if(currentEmployee)refreshAnnualLeaveSummary();
    renderCalendar();
  }catch(e){alert('일정 저장 실패: '+e.message)}
}
async function deleteCalendarEvent(){
  if(!currentCalendarEvent)return;
  if(!confirm(`"${currentCalendarEvent.title}" 일정을 삭제할까요?`))return;
  try{
    const {error}=await sb.from(CAL_TABLE).delete().eq('id',currentCalendarEvent.id);
    if(error)throw error;
    closeCalendarEventModal();
    await loadCalendarEvents(true);
    if(currentEmployee)refreshAnnualLeaveSummary();
    renderCalendar();
  }catch(e){alert('일정 삭제 실패: '+e.message)}
}

async function loadEmployees(){
  const {data,error}=await sb.from(EMP_TABLE).select('*').order('hire_date',{ascending:true,nullsFirst:false}).order('name',{ascending:true});
  if(error)throw error;
  employees=data||[];
  docColumnsReady=!employees.length||Object.prototype.hasOwnProperty.call(employees[0],'doc_pledge_submitted');
  contractRowsByEmployee=new Map();
  try{
    const {data:hist,error:histError}=await sb.from(CONTRACT_TABLE)
      .select('employee_id,sequence_no,contract_start_date,contract_end_date,actual_write_date,status')
      .order('sequence_no',{ascending:true});
    if(histError)throw histError;
    (hist||[]).forEach(r=>{
      const key=String(r.employee_id||'');
      if(!contractRowsByEmployee.has(key))contractRowsByEmployee.set(key,[]);
      contractRowsByEmployee.get(key).push(r);
    });
  }catch(e){
    console.warn('카드용 근로계약 이력 불러오기 실패',e);
  }
  uniReady=null;await loadDepartments();
  render();
}
function filteredBase(){let a=[...employees]; const q=$('searchInput').value.trim().toLowerCase(); if(currentTab==='퇴사자'){a=a.filter(isTerminated);const mm=$('exitMonth')?.value||'';if(mm)a=a.filter(e=>String(e.termination_date||'').slice(0,7)===mm);a.sort((x,y)=>String(y.termination_date||'').localeCompare(String(x.termination_date||''))||x.name.localeCompare(y.name,'ko'))} else if(currentTab==='퇴사예정')a=a.filter(isExitScheduled).sort((x,y)=>daysUntil(x.termination_date)-daysUntil(y.termination_date)); else if(currentTab==='만료예정')a=a.filter(inExpiryList).sort((x,y)=>(contractUnwritten(y)-contractUnwritten(x))||(contractUnwritten(x)?(unwrittenSortKey(y)-unwrittenSortKey(x)):String(currentContractInfo(x).end||'').localeCompare(String(currentContractInfo(y).end||'')))); else {a=a.filter(e=>!isTerminated(e))} a=a.filter(inCompany); if(q)a=a.filter(e=>[e.name,e.phone,e.department,e.visa,e.address,e.interview_route,e.locker_room,e.tax_type,nationalityLabel(e)].some(v=>String(v||'').toLowerCase().includes(q))); return a}
// v004: 대시보드 카드에서 온 '이번 달' 조건
let listFilter='';
const LIST_FILTER_LABEL={hireMonth:'이번 달 입사',exitMonth:'이번 달 퇴사'};
function filtered(){
  if(!listFilter)return filteredBase();
  const m=localDateKey(today()).slice(0,7);
  const q=$('searchInput').value.trim().toLowerCase();
  let a=employees.filter(inCompany).filter(e=>String(listFilter==='hireMonth'?e.hire_date:e.termination_date||'').slice(0,7)===m);
  if(q)a=a.filter(e=>[e.name,e.phone,e.department].some(v=>String(v||'').toLowerCase().includes(q)));
  return a.sort((x,y)=>String(listFilter==='hireMonth'?x.hire_date:x.termination_date).localeCompare(String(listFilter==='hireMonth'?y.hire_date:y.termination_date)));
}
function annualLeaveUsageEvents(employeeId){
  return calendarEvents
    .filter(ev=>ev.event_type==='연차'&&String(ev.employee_id||'')===String(employeeId||''))
    .sort((a,b)=>String(b.start_date||'').localeCompare(String(a.start_date||''))||String(b.created_at||'').localeCompare(String(a.created_at||'')));
}
function leaveUsageDateLabel(ev){
  if(!ev?.start_date)return '-';
  const memo=String(ev.memo||'');
  const monthly=memo.match(/^\[기존 연차대장 월합계\]\s*(\d{4})-(\d{2})/)
    || memo.match(/^\[기존 연차대장\]\s*(\d{4})-(\d{2})/);
  if(monthly)return `${monthly[1]}년 ${Number(monthly[2])}월`;
  if(ev.end_date&&ev.end_date!==ev.start_date)return `${ev.start_date} ~ ${ev.end_date}`;
  return ev.start_date;
}
function ensureLeaveHistoryYears(){
  const select=$('leaveHistoryYear');
  if(!select)return;
  const current=select.value||'전체';
  const years=[...new Set(calendarEvents.filter(e=>e.event_type==='연차'&&e.start_date).map(e=>String(e.start_date).slice(0,4)).filter(Boolean))]
    .sort((a,b)=>Number(b)-Number(a));
  select.innerHTML='<option value="전체">전체기간</option>'+years.map(y=>`<option value="${esc(y)}">${esc(y)}년</option>`).join('');
  select.value=years.includes(current)?current:'전체';
}
function renderAnnualLeaveHistory(){
  if(currentTab!=='연차현황')return;
  setAnnualLeaveHistoryMode(true); ensureLeaveHistoryYears();
  const q=($('leaveHistorySearch')?.value||'').trim().toLowerCase();
  const year=$('leaveHistoryYear')?.value||'전체';
  const rows=employees.filter(e=>!isTerminated(e)).filter(inCompany).filter(e=>!q||[e.name,e.department,e.phone,e.visa].some(v=>String(v||'').toLowerCase().includes(q)));
  let visibleEventCount=0,visibleUsedDays=0,usedEmployeeCount=0;
  const html=rows.map(e=>{
    const current=annualLeaveInfoForEmployee(e), previous=previousAnnualLeavePeriodInfo(e,current);
    const usage=annualLeaveUsageEvents(e.id).filter(ev=>year==='전체'||String(ev.start_date||'').slice(0,4)===year);
    const cur=usage.filter(ev=>ev.start_date>=current.periodStart&&ev.start_date<=current.periodEnd);
    const old=usage.filter(ev=>!(ev.start_date>=current.periodStart&&ev.start_date<=current.periodEnd));
    if(usage.length)usedEmployeeCount++; visibleEventCount+=usage.length; visibleUsedDays+=usage.reduce((s,ev)=>s+(Number(ev.leave_days||1)||0),0);
    const rowsHtml=items=>items.map(ev=>`<button type="button" class="leave-use-row" data-leave-event-id="${esc(ev.id)}"><span class="leave-use-date">${esc(leaveUsageDateLabel(ev))}</span><strong>${esc(formatLeaveDays(Number(ev.leave_days||1)||0))}</strong></button>`).join('');
    const curHtml=`<div class="leave-period-section current"><div class="leave-period-title"><strong>현재 연차기간 사용</strong><span>${formatLeaveDays(current.used)} 차감</span></div>${cur.length?rowsHtml(cur):'<div class="leave-history-empty">현재 기간 사용 이력 없음</div>'}</div>`;
    const prevSummary=previous?`<div class="leave-prev-summary"><span>직전 정산기간 ${esc(previous.periodStart)} ~ ${esc(previous.periodEnd)}</span><b>발생 ${formatLeaveDays(previous.granted)} · 사용 ${formatLeaveDays(previous.used)} · 잔여 ${formatLeaveDays(previous.remaining)}</b></div>`:'';
    const oldHtml=old.length?`<details class="leave-old-details"><summary>이전 연차기간 사용이력 ${old.length}건 보기</summary>${prevSummary}${rowsHtml(old)}</details>`:prevSummary;
    return `<article class="leave-history-card"><div class="leave-history-person"><div class="leave-history-name"><button type="button" class="leave-name-button" data-leave-employee-id="${esc(e.id)}">${esc(e.name)}</button><span>${esc(e.department||'')} · 입사 ${esc(fmtDate(e.hire_date))}</span></div><div class="leave-history-balance"><span>발생 <b>${esc(formatLeaveDays(current.granted))}</b></span>${current.carryover>0?`<span>이월 <b>${esc(formatLeaveDays(current.carryover))}</b></span>`:''}<span>총보유 <b>${esc(formatLeaveDays(current.totalAvailable))}</b></span><span>현재사용 <b>${esc(formatLeaveDays(current.used))}</b></span><span class="remaining${current.remaining<0?' negative':''}">잔여 <b>${esc(formatLeaveDays(current.remaining))}</b></span></div></div><div class="leave-history-period">현재 연차기간 ${esc(current.periodStart||'-')} ~ ${esc(current.periodEnd||'-')} · ${current.periodBasis==='재계약시작일'?'재계약시작일 기준':'입사일 기준'}</div><div class="leave-use-list">${curHtml}${oldHtml}</div></article>`;
  }).join('');
  $('leaveHistoryEmployeeCount').textContent=`${usedEmployeeCount}명`; $('leaveHistoryEventCount').textContent=`${visibleEventCount}건`; $('leaveHistoryUsedDays').textContent=formatLeaveDays(Math.round(visibleUsedDays*10)/10); $('leaveHistoryList').innerHTML=html||'<div class="empty">표시할 직원이 없습니다.</div>';
  renderLeaveTable(rows);document.querySelectorAll('[data-leave-event-id]').forEach(el=>el.addEventListener('click',()=>openCalendarEventModal(el.dataset.leaveEventId))); document.querySelectorAll('[data-leave-employee-id]').forEach(el=>el.addEventListener('click',()=>openLeaveUsage(el.dataset.leaveEmployeeId)));
}
// v084: 연차현황에서 사람을 누르면 직원 상세 대신 연차 사용 내역(날짜·종류·차감일수·합계·잔여)
function leaveUsageKind(ev){
  if(Number(ev?.leave_days)===0.5){const m=String(ev.title||'').match(/(오전|오후)\s*반차/);return m?`${m[1]} 반차`:'반차'}
  return '연차';
}
function leaveUsageSource(ev){
  const memo=String(ev?.memo||'');
  if(memo.startsWith('가나안요청'))return '가나안요청';
  if(/^\[기존 연차대장/.test(memo))return '기존 연차대장';
  return '공유달력';
}
const LEAVE_WD=['일','월','화','수','목','금','토'];
function leaveUsageDateText(ev){
  const label=leaveUsageDateLabel(ev);
  if(label!==ev.start_date)return label;
  const d=parseDate(ev.start_date);return d?`${ev.start_date} (${LEAVE_WD[d.getDay()]})`:label;
}
function openLeaveUsage(id){
  const e=employees.find(x=>String(x.id)===String(id));if(!e)return;
  const cur=annualLeaveInfoForEmployee(e), prev=previousAnnualLeavePeriodInfo(e,cur);
  const all=annualLeaveUsageEvents(e.id);
  const inCur=ev=>cur.periodStart&&ev.start_date>=cur.periodStart&&ev.start_date<=cur.periodEnd;
  const days=ev=>Number(ev.leave_days||1)||0;
  const sum=a=>Math.round(a.reduce((s,ev)=>s+days(ev),0)*10)/10;
  const row=ev=>{const k=leaveUsageKind(ev),src=leaveUsageSource(ev);return `<button type="button" class="lu-row" data-lu-event="${esc(ev.id)}"><span class="lu-date">${esc(leaveUsageDateText(ev))}</span><span class="lu-kind ${k==='연차'?'full':'half'}">${esc(k)}</span><b class="lu-days">${esc(formatLeaveDays(days(ev)))}</b><small class="lu-src">${esc(src)}</small></button>`};
  const sec=(title,items,note)=>`<section class="lu-sec"><div class="lu-sec-head"><strong>${title}</strong><span>${items.length}건 · ${esc(formatLeaveDays(sum(items)))} 사용</span></div>${note?`<div class="lu-note">${note}</div>`:''}${items.length?`<div class="lu-list">${items.map(row).join('')}</div>`:'<div class="leave-history-empty">사용 내역 없음</div>'}</section>`;
  const curItems=all.filter(inCur), oldItems=all.filter(ev=>!inCur(ev));
  const remCls=cur.remaining<0?' neg':'';
  $('leaveUseTitle').textContent=`${e.name} 연차 사용 내역`;
  $('leaveUseBody').innerHTML=`<div class="lu-who">${esc(siteOf(e))}${e.department?` · ${esc(e.department)}`:''} · 입사 ${esc(fmtDate(e.hire_date))}</div>
  <div class="lu-sum"><div><span>발생</span><b>${esc(formatLeaveDays(cur.granted))}</b></div>${cur.carryover>0?`<div><span>이월</span><b>${esc(formatLeaveDays(cur.carryover))}</b></div>`:''}<div><span>총보유</span><b>${esc(formatLeaveDays(cur.totalAvailable))}</b></div><div><span>사용</span><b>${esc(formatLeaveDays(cur.used))}</b></div><div class="rem${remCls}"><span>잔여</span><b>${esc(formatLeaveDays(cur.remaining))}</b></div></div>
  ${sec('현재 연차기간',curItems,cur.periodStart?`${esc(cur.periodStart)} ~ ${esc(cur.periodEnd)}`:'입사일이 없어 기간 계산 불가')}
  ${oldItems.length?sec('이전 기간',oldItems,prev?`직전 ${esc(prev.periodStart)} ~ ${esc(prev.periodEnd)} · 발생 ${esc(formatLeaveDays(prev.granted))} · 사용 ${esc(formatLeaveDays(prev.used))} · 잔여 ${esc(formatLeaveDays(prev.remaining))}`:''):''}
  <p class="lu-help">줄을 누르면 그 일정을 고칠 수 있습니다. 반차는 0.5일로 계산합니다.</p>`;
  $('leaveUseModal').dataset.emp=e.id;
  show($('leaveUseModal'),true);
}
function closeLeaveUsage(){show($('leaveUseModal'),false)}
$('leaveUseClose').onclick=closeLeaveUsage;$('leaveUseCancel').onclick=closeLeaveUsage;
$('leaveUseModal').addEventListener('click',ev=>{if(ev.target.id==='leaveUseModal'){closeLeaveUsage();return}const r=ev.target.closest('[data-lu-event]');if(r){closeLeaveUsage();openCalendarEventModal(r.dataset.luEvent)}});
$('leaveUseEmpBtn').onclick=()=>{const id=$('leaveUseModal').dataset.emp;closeLeaveUsage();if(id)openEdit(id)};
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&!$('leaveUseModal').classList.contains('hidden'))closeLeaveUsage()});

// ===== 가나안ERP (v001): 회사 구분 · 대시보드 · 서류 체크 · 부서 관리 · 엑셀 가져오기 =====
const COMPANIES=['세원','대한전선','삼우1공장','삼우2공장','충주','석문']; // v052: 삼우 4곳 추가
const TAB_LABELS={'공문':'입퇴사 공문','대시보드':'대시보드','직원':'직원 목록','퇴사예정':'퇴사예정','퇴사자':'퇴사자','만료예정':'근로계약 만료','서류':'서류 체크','부서':'부서 관리','달력':'공유달력','연차현황':'연차현황','계정':'계정 관리','피복':'피복 관리','연동':'가나안요청 연동','서명':'서명 만들기','락커':'락커 관리','기숙사':'기숙사 현황','서식':'서류 양식','면접':'면접DB','식비':'식비 상세','급여':'급여 · 세원','삼우근태1':'급여 · 삼우1공장','삼우근태2':'급여 · 삼우2공장','대한근태':'급여 · 대한전선','대한근태c':'급여 · 대한전선 출하반','대한근태p':'급여 · 대한전선 포장반','석문급여':'급여 · 석문','충주급여':'급여 · 충주','가불':'급여 · 가불','기숙사비':'급여 · 기숙사 공제'};
function siteOf(e){return e?.site||'세원'}
// v053: 회사 칩 여러 개 같이 보기 (companyPick 2곳 이상이면 currentCompany='전체' + 고른 회사만)
let companyPick=[];
function pickOk(site){return !companyPick.length||companyPick.includes(site)}
function inCompany(e){return currentCompany==='전체'?pickOk(siteOf(e)):siteOf(e)===currentCompany}
function dashName(e){return (currentCompany==='전체'?`<span class="dn-co">${esc(siteOf(e))}</span>`:'')+esc(e.name)} // v055: 대시보드 이름 앞 회사명
function companyLabel(){return companyPick.length?companyPick.join(' + '):currentCompany==='전체'?'전체 회사':currentCompany}
function tabLabel(){return TAB_LABELS[currentTab]||currentTab}
function updateHeader(){
  $('companyChips')?.classList.toggle('forms-hide',currentTab==='서식'||currentTab==='면접'||currentTab==='공문'); // v066: 서류 양식은 자체 회사 버튼 사용
  show($('dhRosterBtn'),currentTab==='직원'&&currentCompany==='대한전선'); // v261
  if($('pageTitle'))$('pageTitle').textContent=tabLabel();
  if($('subtitle'))$('subtitle').textContent=`${companyLabel()} · ${today().getFullYear()}년 ${today().getMonth()+1}월 ${today().getDate()}일`;
  {const m=document.querySelector('#companyChips [data-company="__multi"]');if(m){m.classList.toggle('on',chipMulti);m.textContent=chipMulti?'같이 보기 ✓':'같이 보기'}}
  document.querySelectorAll('#companyChips [data-company]:not([data-company="__multi"])').forEach(b=>b.classList.toggle('active',companyPick.length?companyPick.includes(b.dataset.company):b.dataset.company===currentCompany));
  // v058: 피복은 대한전선, 락커는 세원을 볼 때만 메뉴에 보임
  const seeSite=x=>currentCompany==='전체'?pickOk(x):currentCompany===x;const navOnly={'피복':'대한전선','락커':'세원','식비':'대한전선','급여':'세원'};
  document.querySelectorAll('#tabs button[data-site]').forEach(b=>{const need=navOnly[b.dataset.site];if(need)b.classList.toggle('hidden',!seeSite(need))});
  if(navOnly[currentTab]&&!seeSite(navOnly[currentTab])){setTimeout(()=>goTab('대시보드'),0)}
  {const ok=seeSite('삼우1공장')||seeSite('삼우2공장'),o1=seeSite('삼우1공장'),o2=seeSite('삼우2공장');document.querySelectorAll('#tabs button[data-site="공문"]').forEach(b=>b.classList.toggle('hidden',!ok));document.querySelectorAll('#tabs button[data-site="삼우근태1"]').forEach(b=>b.classList.toggle('hidden',!o1));document.querySelectorAll('#tabs button[data-site="삼우근태2"]').forEach(b=>b.classList.toggle('hidden',!o2));{const od=seeSite('대한전선');document.querySelectorAll('#tabs button[data-site^="대한근태"]').forEach(b=>b.classList.toggle('hidden',!od));if(!od&&String(currentTab).startsWith('대한근태'))setTimeout(()=>goTab('대시보드'),0)}if((currentTab==='공문'&&!ok)||(currentTab==='삼우근태1'&&!o1)||(currentTab==='삼우근태2'&&!o2)){const to=currentTab==='삼우근태1'&&o2?'삼우근태2':currentTab==='삼우근태2'&&o1?'삼우근태1':'대시보드';setTimeout(()=>goTab(to),0)}{const os=seeSite('석문');document.querySelectorAll('#tabs button[data-site="석문급여"]').forEach(b=>b.classList.toggle('hidden',!os));if(!os&&currentTab==='석문급여')setTimeout(()=>goTab('대시보드'),0);const oc=seeSite('충주');document.querySelectorAll('#tabs button[data-site="충주급여"]').forEach(b=>b.classList.toggle('hidden',!oc));if(!oc&&currentTab==='충주급여')setTimeout(()=>goTab('대시보드'),0)}} // v097: 입퇴사 공문은 삼우를 볼 때만
  const cs=$('companySelect');if(cs){let o=cs.querySelector('option[value="__pick"]');if(companyPick.length){if(!o){o=document.createElement('option');o.value='__pick';cs.appendChild(o)}o.textContent=companyPick.join(' + ');cs.value='__pick'}else{if(o)o.remove();cs.value=currentCompany}}
}
function setCompany(c,pick){if(lockedSite){c=lockedSite;pick=null}companyPick=pick&&pick.length>1?COMPANIES.filter(x=>pick.includes(x)):[];currentCompany=companyPick.length?'전체':COMPANIES.includes(c)?c:'전체';if(currentTab==='달력')renderCalendar();else if(currentTab==='연차현황')renderAnnualLeaveHistory();else render();updateHeader()}
// v053: 칩을 누르면 더하기/빼기 (전체 회사 칩은 처음으로)
let chipMulti=false; // v060: '같이 보기'를 켰을 때만 여러 회사 같이 고르기
function toggleCompanyChip(c){if(c==='__multi'){chipMulti=!chipMulti;if(!chipMulti&&companyPick.length)setCompany('전체');else updateHeader();return}if(lockedSite||c==='전체'||!COMPANIES.includes(c)||!chipMulti)return setCompany(c);const cur=companyPick.length?[...companyPick]:currentCompany==='전체'?[]:[currentCompany];const next=cur.includes(c)?cur.filter(x=>x!==c):[...cur,c];if(next.length>1)return setCompany('전체',next);setCompany(next[0]||'전체')}
function hideErpViews(){['dashboardView','docsView','deptView','accountsView','uniformView','linkView','signView','lockerView','dormView','formsView','interviewView','noticeView','mealView','payView','swView','gbView','smView','cjView'].forEach(id=>show($(id),false));show($('toolbarSection'),true)}
function showErpView(id){
  hideErpViews();
  show($('statsSection'),false);show($('employeeSection'),false);show($('toolbarSection'),false);
  show($('calendarView'),false);show($('annualLeaveHistoryView'),false);show($('addBtn'),true);
  show($(id),true);
}
function contractStageCount(){return monthFirstSite($('site')?.value)?4:5}
function updateContractRuleHelp(){
  const el=$('contractRuleHelp');if(!el)return;
  el.textContent=monthFirstSite($('site').value)
    ?'규칙: 1차 1개월 → 2차 1개월 → 3차 1개월 → 4차 9개월 (입사일 기준 총 1년, 4차 종료일 = 입사 1년 전날). 필요한 차수만 골라 자동생성할 수 있습니다.'
    :'입사일 기준으로 필요한 차수만 골라 자동생성할 수 있습니다. 1차 1주 → 2~4차 각 1개월 → 5차는 4차 종료 다음날부터 입사일 기준 1년이 되는 전날까지 자동 계산됩니다.';
}
function renderContractStageButtons(n){
  const box=$('contractStageButtons');if(!box)return;
  box.innerHTML=Array.from({length:n},(_,i)=>`<button type="button" data-contract-stage="${i+1}">${i+1}차</button>`).join('')+`<button type="button" data-contract-stage="all" class="primary">1~${n}차 전체</button>`;
}
function setDocFields(e){
  const ready=docV8Ready();
  [['docId','doc_id_submitted'],['docBank','doc_bank_submitted'],['usesDorm','uses_dorm'],['docDorm','doc_dorm_submitted']].forEach(([id,k])=>{const el=$(id);if(el){el.disabled=!ready;el.checked=!!e?.[k]}});
  if($('referralPaid')){$('referralPaid').checked=!!e?.referral_fee_paid;$('referralPaidOn').value=e?.referral_fee_paid_on||'';setTimeout(syncReferralBox,0)}
  fillDeptDatalist();
}
// 근로계약서: 현재(또는 다음) 계약 차수에 실제 작성일이 있으면 완료
function contractDocStatus(e){
  const info=currentContractInfo(e);
  if(!info.row)return {ok:false,label:'계약 없음',cls:'no'};
  if(info.row.actual_write_date)return {ok:true,label:`${info.row.sequence_no||''}차 완료`,cls:'ok'};
  return {ok:false,label:`${info.row.sequence_no||''}차 미작성`,cls:'no'};
}
function missingDocs(e){
  const m=[];
  if(!contractDocStatus(e).ok)m.push('근로계약서');
  if(docV8Ready()){if(!idDocOk(e))m.push('신분증');if(!bankDocOk(e))m.push('통장사본');if(e.uses_dorm&&!e.doc_dorm_submitted)m.push('기숙사 계약서')}
  return m;
}
function activeInCompany(){return employees.filter(e=>!isTerminated(e)).filter(inCompany)}
// v070: 세원 직원 중 면접경로에 '소개'가 들어간 사람 → 소개비 지급 체크 (안 하면 빨강)
function referralReady(){return !employees.length||Object.prototype.hasOwnProperty.call(employees[0],'referral_fee_paid')}
function isReferral(e){return siteOf(e)==='세원'&&/소개/.test(String(e?.interview_route||''))}
// 소개비는 소개로 온 사람이 3개월 이상 근무하면 지급 → 입사일 + 3개월부터 '미지급' 빨강, 그 전엔 '지급 예정'
const REFERRAL_MONTHS=3; // v073: 소개비는 입사 3개월 후 지급 (v070은 1개월)
function referralDue(e){return e?.hire_date?addMonthsISO(e.hire_date,REFERRAL_MONTHS):''}
function referralOpen(e){return referralReady()&&isReferral(e)&&!isTerminated(e)&&!e.referral_fee_paid}
function referralUnpaid(e){if(!referralOpen(e))return false;const d=referralDue(e);return !d||d<=localDateKey(today())}
function referralPending(e){return referralOpen(e)&&!referralUnpaid(e)}
function referralWho(e){return String(e?.interview_route||'').replace(/\s*(씨|님)?\s*소개\s*$/,'').trim()}
// v073: 소개비는 소개한 사람(면접경로에 적힌 이름) 줄에 표시. 이름이 직원 명단에 없으면 소개받은 사람 줄에 표시
function referrerByName(name,selfId,route){const nz=v=>String(v||'').replace(/\s/g,'');const pick=c=>c.find(x=>!isTerminated(x)&&siteOf(x)==='세원')||c.find(x=>!isTerminated(x))||c[0]||null;
  const others=employees.filter(x=>x.id!==selfId&&nz(x.name).length>=2);
  if(name){const c=others.filter(x=>nz(x.name)===nz(name));if(c.length)return pick(c)}
  // v075: '최춘심씨가 소개', '소개 최춘심(반장)'처럼 써도 면접경로 안에 들어 있는 직원 이름을 찾음 (긴 이름 먼저)
  const r=nz(route);if(!r)return null;const c=others.filter(x=>r.includes(nz(x.name))).sort((a,b)=>nz(b.name).length-nz(a.name).length);if(!c.length)return null;const best=nz(c[0].name).length;return pick(c.filter(x=>nz(x.name).length===best))}
function referrerOf(e){return isReferral(e)?referrerByName(referralWho(e),e.id,e.interview_route):null}
function referralHost(e){const r=referrerOf(e);return r&&!isTerminated(r)&&inCompany(r)?r:e}
function referralsHostedBy(x){return employees.filter(e=>isReferral(e)&&!isTerminated(e)&&referralHost(e).id===x.id)}
function hostUnpaid(x){return referralsHostedBy(x).some(referralUnpaid)}
function referralItemLabel(x,e){return e.id===x.id?`${referrerOf(e)?.name||referralWho(e)||e.interview_route} 소개`:`${e.name} 소개`}
function syncReferralBox(){const box=$('referralBox');if(!box)return;const on=$('site').value==='세원'&&/소개/.test($('interviewRoute').value||'');show(box,on);if($('referralWhoNote')){const who=referralWho({interview_route:$('interviewRoute').value});const r=referrerByName(who,$('empId').value,$('interviewRoute').value);$('referralWhoNote').textContent=!who?'':r?(isTerminated(r)?`소개한 사람 ${r.name}은(는) 퇴사자라 이 사람 줄에 표시됩니다.`:`소개한 사람: ${r.name} → 소개비 표시는 ${r.name} 줄에 나옵니다.`):`소개한 사람 '${who}'은(는) 직원 명단에 없어 이 사람 줄에 표시됩니다.`}const hd=$('hireDate')?.value||'',due=hd?addMonthsISO(hd,REFERRAL_MONTHS):'',t=localDateKey(today()),paid=$('referralPaid').checked;box.classList.toggle('due',!paid&&(!due||due<=t));if($('referralDueNote'))$('referralDueNote').textContent=paid?'':!due?'입사일을 넣으면 지급할 날짜가 나옵니다.':due<=t?`3개월 근무 완료 (${fmtDate(due)}부터 지급 대상) → 아직 미지급`:`3개월 근무 후 ${fmtDate(due)}부터 지급 (${daysUntil(due)}일 남음)`;const ready=referralReady();['referralPaid','referralPaidOn'].forEach(id=>{if($(id))$(id).disabled=!ready});show($('referralSetupNote'),!ready)}
function updateNavDocCount(){
  const el=$('navDocCount');if(!el)return;
  const n=activeInCompany().filter(e=>missingDocs(e).length||hostUnpaid(e)).length;
  el.textContent=n;show(el,n>0);
}
function addDaysKey(key,n){return addDaysISO(key,n)}
function mdLabel(key){const p=isoParts(key);if(!p)return key||'-';const d=new Date(p.y,p.m-1,p.d);return `${p.m}/${p.d} (${'일월화수목금토'[d.getDay()]})`}
function miniTable(head,rows,empty){
  if(!rows.length)return `<div class="dash-empty">${esc(empty)}</div>`;
  return `<table class="erp-table compact"><thead><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}
function eventInCompany(ev){return !ev.site||ev.site==='전체'||(currentCompany==='전체'?pickOk(ev.site):ev.site===currentCompany)}
function weekEvents(){
  const start=localDateKey(today()), end=addDaysKey(start,6);
  const list=[];
  calendarEvents.forEach(ev=>{const s=ev.start_date,e=ev.end_date||ev.start_date;if(s&&s<=end&&e>=start&&eventInCompany(ev))list.push({...ev,date:s<start?start:s})});
  [...autoHireEvents(),...autoTerminationEvents()].forEach(ev=>{if(ev.start_date>=start&&ev.start_date<=end&&eventInCompany(ev))list.push({...ev,date:ev.start_date})});
  employees.filter(e=>!isTerminated(e)&&inCompany(e)).forEach(e=>{
    const mmdd=residentBirthdayMMDD(e.resident_no);if(!mmdd)return;
    [today().getFullYear(),today().getFullYear()+1].forEach(y=>{const d=birthdayDateForYear(mmdd,y);if(d&&d>=start&&d<=end)list.push({event_type:'생일',title:`${e.name} 생일`,date:d,employee_id:e.id,site:siteOf(e)})});
  });
  return list.sort((a,b)=>a.date.localeCompare(b.date)||String(a.title||'').localeCompare(String(b.title||''),'ko'));
}
const TYPE_BADGE={'특근':'wt','조출':'wt','잔업':'wt','연차':'bl','휴가':'bl','입사':'ok','퇴사':'no','생일':'gy','계약만료':'wt','결근':'no','지각/조퇴':'wt','면접':'gy','기타':'gy'};
function renderDashboard(){
  if(currentTab!=='대시보드')return;
  showErpView('dashboardView');
  const act=activeInCompany();
  const todayKey=localDateKey(today()), monthKey=todayKey.slice(0,7);
  const inMonth=k=>String(k||'').slice(0,7)===monthKey;
  const expiring=act.filter(isExpiring);
  const docsMissing=act.filter(e=>missingDocs(e).length);
  $('dashActive').textContent=act.length;
  $('dashHireMonth').textContent=employees.filter(inCompany).filter(e=>inMonth(e.hire_date)).length;
  $('dashExitMonth').textContent=employees.filter(inCompany).filter(e=>inMonth(e.termination_date)).length;
  $('dashExpiring').textContent=expiring.length;
  $('dashDocs').textContent=docsMissing.length;

  // 부서별 인원
  const dept=new Map();act.forEach(e=>{const k=String(e.department||'').trim()||'미지정';dept.set(k,(dept.get(k)||0)+1)});
  const depts=[...dept.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));
  const max=Math.max(1,...depts.map(d=>d[1]));
  $('dashDeptTotal').textContent=`재직 ${act.length}명`;
  const barH=([k,n],i)=>`<div class="dash-bar${i>3?' light':''}"><span title="${esc(k)}">${esc(k)}</span><i style="width:${Math.max(4,Math.round(n/max*100))}%"></i><b>${n}</b></div>`;
  // v046: 산업전선·포장·매니저/사무처럼 큰 묶음으로 나눠 보여 줌
  const dg=new Map();act.forEach(e=>{const g=bigGroupLabel(e);if(!dg.has(g))dg.set(g,[]);dg.get(g).push(e)});
  const gOrder=g=>/매니저|사무/.test(g)?0:/산업전선/.test(g)?1:/포장/.test(g)?2:3;
  const groups=[...dg.entries()].sort((a,b)=>gOrder(a[0])-gOrder(b[0])||a[0].localeCompare(b[0],'ko'));
  $('dashDept').innerHTML=!depts.length?'<div class="dash-empty">재직자가 없습니다.</div>':groups.length<2?depts.map(barH).join(''):groups.map(([g,list])=>{const m=new Map();list.forEach(e=>{const k=String(e.department||'').trim()||'미지정';m.set(k,(m.get(k)||0)+1)});const rows=[...m.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));return `<div class="dash-dg"><div class="dash-dg-h">${esc(g)} <span>${list.length}명</span></div>${rows.map(barH).join('')}</div>`}).join('');

  // 이번 주
  const week=weekEvents();
  const weekLeave=new Set(week.filter(e=>e.event_type==='연차').map(e=>e.employee_id||e.title)).size;
  const weekBirth=week.filter(e=>e.event_type==='생일').length;
  const upcomingHire=employees.filter(inCompany).filter(e=>e.hire_date&&e.hire_date>todayKey);
  const exitSched=employees.filter(inCompany).filter(isExitScheduled);
  const todo=[
    ['wt','계약',`근로계약 만료 7일 이내 <b>${expiring.length}명</b>${act.filter(contractUnwritten).length?` · <span class="b no">계약서 미작성 ${act.filter(contractUnwritten).length}명</span>`:''}`,'만료예정'],
    ['gy','생일',`이번 주 생일 <b>${weekBirth}명</b>`,'달력'],
    ['bl','연차',`이번 주 연차 사용 <b>${weekLeave}명</b>`,'달력'],
    ['wt','서류',`서류 미제출 <b>${docsMissing.length}명</b>`,'서류'],
    ...(currentCompany==='전체'||currentCompany==='세원'?[[act.filter(referralUnpaid).length?'no':'gy','소개비',`소개비 미지급 <b>${act.filter(referralUnpaid).length}명</b>${act.filter(referralUnpaid).length?' <small>('+esc(act.filter(referralUnpaid).map(e=>{const h=referralHost(e);return h.id===e.id?e.name:`${h.name}←${e.name}`}).slice(0,4).join(', '))+(act.filter(referralUnpaid).length>4?' 외':'')+')</small>':''}${act.filter(referralPending).length?` <small class="muted">· 3개월 안 된 ${act.filter(referralPending).length}명은 지급 예정</small>`:''}`,'서류']]:[]),
    ['bl','입사',`입사 예정 <b>${upcomingHire.length}명</b>${upcomingHire.length?` (${esc(upcomingHire.map(e=>e.hire_date.slice(5).replace('-','/')).sort()[0])}부터)`:''}`,'직원'],
    ['no','퇴사',`퇴사 예정 <b>${exitSched.length}명</b>`,'퇴사예정']
  ];
  $('dashTodo').innerHTML=todo.map(([c,tag,txt,go])=>`<li><button type="button" data-goto="${go}"><span class="b ${c}">${tag}</span> ${txt}</button></li>`).join('');

  $('dashWeek').innerHTML=miniTable(['날짜','구분','내용'],week.slice(0,12).map(ev=>`<tr${ev.employee_id?` data-emp="${esc(ev.employee_id)}"`:''}><td>${esc(mdLabel(ev.date))}</td><td><span class="b ${TYPE_BADGE[ev.event_type]||'gy'}">${esc(ev.event_type)}</span></td><td>${esc(ev.title||'')}${ev.event_type==='연차'&&ev.leave_days?` · ${esc(formatLeaveDays(Number(ev.leave_days)))}`:''}</td></tr>`),'이번 주 일정이 없습니다.');

  // v074: 계약이 이미 끝났는데 새 계약이 없는 재직자(재계약 받아야 할 사람)도 위에 빨강으로 표시
  // v079: 근로계약서 미작성 재직자도 맨 위에 빨강 '계약서 미작성'
  const soon=act.map(e=>({e,c:currentContractInfo(e),u:contractUnwritten(e)})).filter(x=>x.u||(x.c.days!==null&&x.c.days<=30)).sort((a,b)=>(b.u-a.u)||(a.u?(unwrittenSortKey(b.e)-unwrittenSortKey(a.e)):((a.c.days??1e9)-(b.c.days??1e9))));
  const pastN=soon.filter(x=>x.c.days!==null&&x.c.days<0).length,unN=soon.filter(x=>x.u).length,redN=soon.filter(x=>x.u||(x.c.days!==null&&x.c.days<0)).length,shown=soon.slice(0,Math.max(10,redN+5));
  const notes=[unN?`근로계약서 미작성 <b>${unN}명</b>`:'',pastN?`계약 끝났는데 새 계약 없음 <b>${pastN}명</b>`:''].filter(Boolean);
  $('dashContracts').innerHTML=(notes.length?`<div class="dash-past-note">${notes.join(' · ')} · 받아야 합니다</div>`:'')+miniTable(['성명','부서','차수','만료일','남은 날'],shown.map(({e,c,u})=>`<tr data-emp="${esc(e.id)}"${u||c.days<0?' class="ctr-past"':''}><td>${dashName(e)}</td><td>${esc(e.department||'-')}</td><td>${(u?c.row?.sequence_no:c.seq)?esc((u?c.row.sequence_no:c.seq)+'차'):'-'}${c.row?.contract_kind?` <small>${esc(c.row.contract_kind)}</small>`:''}</td><td>${u?(unwrittenSince(e).kind==='만료'?esc(mdLabel(unwrittenSince(e).base)):'-'):c.end?esc(mdLabel(c.end)):'-'}</td><td>${u?UNWRITTEN_BADGE+' '+unwrittenPill(e):c.days===null?'':`<span class="b ${c.days<0?'no':c.days<=7?'wt':'gy'}">${c.days<0?Math.abs(c.days)+'일 지남':c.days===0?'오늘':c.days+'일'}</span>`}</td></tr>`),'30일 안에 끝나는 계약이 없습니다.')+(soon.length>shown.length?`<div class="muted dash-more">그 외 ${soon.length-shown.length}명은 근로계약 만료 탭에서 보기</div>`:'');

  const leaves=act.map(e=>{try{return {e,i:annualLeaveInfoForEmployee(e)}}catch(err){return null}}).filter(x=>x&&x.i&&Number(x.i.totalAvailable)>0).sort((a,b)=>a.i.remaining-b.i.remaining);
  $('dashLeave').innerHTML=miniTable(['성명','부서','보유','사용','잔여'],leaves.slice(0,6).map(({e,i})=>`<tr data-emp="${esc(e.id)}"><td>${dashName(e)}</td><td>${esc(e.department||'-')}</td><td>${esc(formatLeaveDays(i.totalAvailable))}</td><td>${esc(formatLeaveDays(i.used))}</td><td><span class="b ${i.remaining<=1?'no':i.remaining<=2?'wt':'gy'}">${esc(formatLeaveDays(i.remaining))}</span></td></tr>`),'연차가 발생한 직원이 없습니다.');

  const from=addDaysKey(todayKey,-30), to=addDaysKey(todayKey,30);
  const recent=[];
  employees.filter(inCompany).forEach(e=>{
    if(e.hire_date&&e.hire_date>=from&&e.hire_date<=to)recent.push({e,kind:'입사',date:e.hire_date});
    if(e.termination_date&&e.termination_date>=from&&e.termination_date<=to)recent.push({e,kind:'퇴사',date:e.termination_date});
  });
  recent.sort((a,b)=>b.date.localeCompare(a.date));
  $('dashRecent').innerHTML=miniTable(['성명','구분','부서','날짜'],recent.slice(0,8).map(r=>`<tr data-emp="${esc(r.e.id)}"><td>${dashName(r.e)}</td><td><span class="b ${r.kind==='입사'?'ok':'no'}">${r.kind==='퇴사'&&r.date>todayKey?'퇴사예정':r.kind}</span></td><td>${esc(r.e.department||'-')}</td><td>${esc(mdLabel(r.date))}${r.date>todayKey?' 예정':''}</td></tr>`),'최근 입·퇴사가 없습니다.');
}
function renderDocsView(){
  if(currentTab!=='서류')return;
  showErpView('docsView');
  const ready=docV8Ready();
  show($('docsSetupNotice'),!ready);
  const only=$('docsOnlyMissing').checked;
  const rows=activeInCompany().filter(e=>!only||missingDocs(e).length||hostUnpaid(e)).sort((a,b)=>String(a.hire_date||'').localeCompare(String(b.hire_date||''))||a.name.localeCompare(b.name,'ko'));
  const box=(e,key,on='있음',off='없음')=>ready?`<label class="doc-toggle"><input type="checkbox" data-doc="${key}" data-id="${esc(e.id)}" ${e[key]?'checked':''}> <span class="b ${e[key]?'ok':'no'}">${e[key]?on:off}</span></label>`:'<span class="b gy">-</span>';
  const idCell=e=>ready?docPhotoCell(e,'id'):'<span class="b gy">-</span>';
  const dormCell=e=>ready?`<label class="doc-toggle"><input type="checkbox" data-doc="uses_dorm" data-id="${esc(e.id)}" ${e.uses_dorm?'checked':''}> <span class="b ${e.uses_dorm?'bl':'gy'}">${e.uses_dorm?'사용':'안 씀'}</span></label>${e.dormitory_address?`<small class="dorm-addr">${esc(e.dormitory_address)}${e.dormitory_entry_date?' · '+esc(e.dormitory_entry_date)+' 입실':''}</small>`:''}`:'<span class="b gy">-</span>';
  const refOne=(x,e)=>`<div class="ref-item"><label class="doc-toggle"><input type="checkbox" data-doc="referral_fee_paid" data-id="${esc(e.id)}" ${e.referral_fee_paid?'checked':''}> <span class="b ${e.referral_fee_paid?'ok':referralPending(e)?'gy':'no'}">${e.referral_fee_paid?'지급':referralPending(e)?esc(mdLabel(referralDue(e)))+' 지급 예정':'미지급'}</span></label><small class="dorm-addr ref-sub">${esc(referralItemLabel(x,e))}${e.referral_fee_paid?(e.referral_fee_paid_on?' · '+esc(fmtDate(e.referral_fee_paid_on))+' 지급':''):referralPending(e)?' · '+daysUntil(referralDue(e))+'일 남음':referralDue(e)?' · '+esc(fmtDate(referralDue(e)))+'부터 지급 대상':''}</small>${e.id===x.id&&referralWho(e)?`<small class="dorm-addr ref-sub muted">${referrerOf(e)?(isTerminated(referrerOf(e))?'(소개자 퇴사)':'(소개자는 다른 회사)'):'(소개자 명단에 없음)'}</small>`:''}</div>`;
  const refCell=x=>{if(!referralReady())return isReferral(x)?'<span class="b gy">SQL 필요</span>':'<span class="muted">-</span>';const items=referralsHostedBy(x);const r=referrerOf(x);const note=r&&referralHost(x).id!==x.id?`<small class="dorm-addr ref-sub">${esc(r.name)} 소개로 입사</small>`:'';return items.length||note?items.map(e=>refOne(x,e)).join('')+note:'<span class="muted">-</span>'};
  $('docsTable').innerHTML=rows.length?rows.map(e=>{const c=contractDocStatus(e);return `<tr><td><button type="button" class="link-btn" data-emp="${esc(e.id)}">${esc(e.name)}</button>${smsSentTag(e)}</td><td>${esc(siteOf(e))}</td><td>${esc(e.department||'-')}</td><td>${esc(fmtDate(e.hire_date))}</td><td><button type="button" class="link-btn" data-emp="${esc(e.id)}"><span class="b ${c.cls}">${esc(c.label)}</span></button>${smsCam(e,'계약')}</td><td>${idCell(e)}</td><td>${ready?docPhotoCell(e,'bank'):'<span class="b gy">-</span>'}</td><td>${dormCell(e)}</td><td>${e.uses_dorm?box(e,'doc_dorm_submitted')+smsCam(e,'기숙'):'<span class="muted">-</span>'}</td><td>${refCell(e)}</td></tr>`}).join(''):`<tr><td colspan="10" class="dash-empty">${only?'서류·소개비가 모두 갖춰졌습니다.':'표시할 직원이 없습니다.'}</td></tr>`;
  smsLoadPhotos();
}
async function toggleDoc(id,key,checked){
  const patch={[key]:checked};if(key==='referral_fee_paid')patch.referral_fee_paid_on=checked?localDateKey(today()):null;
  const {error}=await sb.from(EMP_TABLE).update(patch).eq('id',id);
  if(error){alert('저장 실패: '+error.message);renderDocsView();return}
  const e=employees.find(x=>x.id===id);if(e)Object.assign(e,patch);
  updateNavDocCount();renderDocsView();
}
// v009: 부서 관리 — 이름 칸 바로 고치기, ▲▼ 순서, 묶음 고르기, 칸에서 바로 추가
function deptOrder(site,name){const r=deptRows.find(x=>x.site===site&&x.name===name);return r&&r.sort_no?r.sort_no:9999}
function deptSections(){
  const groups=new Map();const add=(site,dept,e)=>{const k=`${site}|${dept}`;if(!groups.has(k))groups.set(k,[]);if(e)groups.get(k).push(e)};
  activeInCompany().forEach(e=>add(siteOf(e),String(e.department||'').trim(),e));
  deptRows.filter(r=>(currentCompany==='전체'?pickOk(r.site):r.site===currentCompany)).forEach(r=>add(r.site,r.name,null));
  const sec=new Map();
  for(const [k,arr] of groups){const [site,name]=k.split('|');const parent=name?deptParent(site,name):(site==='대한전선'?'산업전선':'');const sk=`${site}|${parent}`;if(!sec.has(sk))sec.set(sk,{site,parent,depts:[]});sec.get(sk).depts.push({site,name,arr})}
  if(currentCompany!=='세원'&&!lockedSite||lockedSite==='대한전선')['산업전선','포장'].forEach(p=>{if(currentCompany==='세원')return;const sk=`대한전선|${p}`;if(!sec.has(sk))sec.set(sk,{site:'대한전선',parent:p,depts:[]})});
  const list=[...sec.values()].sort((a,b)=>a.site.localeCompare(b.site,'ko')||(a.parent==='포장')-(b.parent==='포장'));
  list.forEach(x=>x.depts.sort((a,b)=>(!a.name)-(!b.name)||deptOrder(a.site,a.name)-deptOrder(b.site,b.name)||a.name.localeCompare(b.name,'ko')));
  return list;
}
let deptSortables=[];
function renderDeptView(){
  if(currentTab!=='부서')return;
  showErpView('deptView');show($('addBtn'),false);
  show($('deptNotice'),!deptReady);
  deptSortables.forEach(x=>{try{x.destroy()}catch(e){}});deptSortables=[];
  const secs=deptSections();
  $('deptList').innerHTML=secs.length?secs.map(sec=>{const total=sec.depts.reduce((n,d)=>n+d.arr.length,0);
    return `<div class="dept-group" data-site="${esc(sec.site)}" data-parent="${esc(sec.parent)}"><div class="dept-group-title"><b>${esc(sec.parent||sec.site)}</b>${sec.parent&&currentCompany==='전체'?`<small>${esc(sec.site)}</small>`:''}<span>${total}명</span></div><div class="dept-rows">`+
    sec.depts.map(d=>{const mem=d.arr.sort((a,b)=>a.name.localeCompare(b.name,'ko'));
      return `<div class="dept-row${d.name?'':' no-drag'}" data-site="${esc(d.site)}" data-name="${esc(d.name)}">`+
      `<span class="dept-grip" aria-hidden="true">${d.name?'⋮⋮':''}</span><div class="dept-main"><div class="dept-top">`+
      (d.name?`<input class="dept-name" value="${esc(d.name)}" data-old="${esc(d.name)}" maxlength="40" enterkeyhint="done" aria-label="부서 이름 (눌러서 고치기)">`:`<span class="dept-name-none">부서 미지정</span>`)+
      `<span class="dept-n">${d.arr.length}</span>${d.name&&!d.arr.length?`<button type="button" class="dept-del">지우기</button>`:''}</div>`+
      `<div class="dept-people" data-site="${esc(d.site)}" data-dept="${esc(d.name)}">${mem.map(e=>`<button type="button" class="dept-person" data-emp="${esc(e.id)}" data-pid="${esc(e.id)}">${esc(e.name)}</button>`).join('')}</div></div></div>`}).join('')+
    `</div><form class="dept-add"><input placeholder="+ 새 부서 이름 적고 엔터" maxlength="40" enterkeyhint="done"><button type="submit">추가</button></form></div>`}).join(''):'<div class="empty">재직자가 없습니다.</div>';
  if(!window.Sortable)return;
  const touch={delay:180,delayOnTouchOnly:true,touchStartThreshold:6,animation:150,forceFallback:true,fallbackTolerance:4,fallbackOnBody:true};
  document.querySelectorAll('#deptList .dept-rows').forEach(el=>{const site=el.closest('.dept-group').dataset.site;
    deptSortables.push(Sortable.create(el,{...touch,group:{name:'dept-'+site,pull:true,put:true},draggable:'.dept-row:not(.no-drag)',filter:'input,button,.dept-people',preventOnFilter:false,ghostClass:'drag-ghost',chosenClass:'drag-chosen',
      onEnd:ev=>{if(ev.from===ev.to&&ev.oldIndex===ev.newIndex)return;const it=ev.item.dataset.name;setTimeout(()=>saveDeptDrag(ev.from,ev.to,it),80)}}))});
  document.querySelectorAll('#deptList .dept-people').forEach(el=>{
    deptSortables.push(Sortable.create(el,{...touch,group:'people-'+el.dataset.site,sort:false,ghostClass:'drag-ghost',chosenClass:'drag-chosen',
      onEnd:ev=>{if(ev.from===ev.to)return;const a=[ev.item.dataset.pid,ev.to.dataset.dept,ev.from.dataset.dept];setTimeout(()=>movePerson(...a),80)}}))});
}
async function saveDeptDrag(fromEl,toEl,movedName){
  if(!deptReady){deptToast('순서 바꾸기는 v008 SQL을 설치한 뒤 됩니다.',true);renderDeptView();return}
  const lists=[...new Set([fromEl,toEl])].map(el=>{const g=el.closest('.dept-group');return {site:g.dataset.site,parent:g.dataset.parent||null,names:[...el.querySelectorAll('.dept-row')].map(r=>r.dataset.name).filter(Boolean)}});
  const rows=lists.flatMap(l=>l.names.map((name,i)=>({site:l.site,name,parent:l.site==='대한전선'?l.parent:(deptRows.find(r=>r.site===l.site&&r.name===name)?.parent??null),sort_no:i+1})));
  rows.forEach(r=>{const x=deptRows.find(d=>d.site===r.site&&d.name===r.name);if(x){x.sort_no=r.sort_no;x.parent=r.parent}else deptRows.push({...r})});
  if(fromEl!==toEl&&movedName)deptToast(`'${movedName}' → ${lists[1].parent||lists[1].site}`)
  renderDeptView();
  const {error}=await sb.from('erp_departments').upsert(rows,{onConflict:'site,name'});
  if(error){deptToast('저장 실패: '+error.message,true);await loadDepartments();renderDeptView()}
}
async function movePerson(id,toDept,fromDept){
  const e=employees.find(x=>x.id===id);if(!e){renderDeptView();return}
  const {error}=await sb.from(EMP_TABLE).update({department:toDept||null}).eq('id',id);
  if(error){deptToast('옮기기 실패: '+error.message,true);renderDeptView();return}
  e.department=toDept||null;deptToast(`${e.name}: ${fromDept||'미지정'} → ${toDept||'미지정'}`);renderDeptView();
}
function deptToast(t,err){const el=$('deptMsg');if(!el)return;el.textContent=t;el.style.color=err?'#b91c1c':'';show(el,!!t);clearTimeout(deptToast._t);deptToast._t=setTimeout(()=>show(el,false),3500)}
async function saveDeptOrder(site,parent,names){
  const rows=names.map((name,i)=>({site,name,parent:site==='대한전선'?parent:(deptRows.find(r=>r.site===site&&r.name===name)?.parent??null),sort_no:i+1}));
  rows.forEach(r=>{const x=deptRows.find(d=>d.site===r.site&&d.name===r.name);if(x){x.sort_no=r.sort_no;x.parent=r.parent}else deptRows.push({...r})});
  renderDeptView();
  const {error}=await sb.from('erp_departments').upsert(rows,{onConflict:'site,name'});
  if(error){deptToast('순서 저장 실패: '+error.message,true);await loadDepartments();renderDeptView()}
}
async function moveDept(row,dir){
  const g=row.closest('.dept-group');const names=[...g.querySelectorAll('.dept-row')].map(r=>r.dataset.name).filter(Boolean);
  const i=names.indexOf(row.dataset.name),j=i+dir;if(i<0||j<0||j>=names.length)return;[names[i],names[j]]=[names[j],names[i]];
  await saveDeptOrder(g.dataset.site,g.dataset.parent,names);
  const again=[...$('deptList').querySelectorAll('.dept-row')].find(r=>r.dataset.site===g.dataset.site&&r.dataset.name===names[j]);again?.querySelector(`[data-move="${dir}"]:not([disabled])`)?.focus();
}
async function renameDept(site,oldName,newName){
  newName=String(newName||'').trim();if(!newName||newName===oldName){renderDeptView();return}
  const targets=employees.filter(e=>siteOf(e)===site&&String(e.department||'').trim()===oldName);
  const exists=deptRows.some(r=>r.site===site&&r.name===newName)||employees.some(e=>siteOf(e)===site&&String(e.department||'').trim()===newName);
  if(exists&&!confirm(`'${newName}' 부서가 이미 있습니다. '${oldName}' ${targets.length}명을 '${newName}'(으)로 합칠까요?`)){renderDeptView();return}
  if(targets.length){const {error}=await sb.from(EMP_TABLE).update({department:newName}).in('id',targets.map(e=>e.id));if(error){deptToast('바꾸기 실패: '+error.message,true);renderDeptView();return}targets.forEach(e=>e.department=newName)}
  if(deptReady){const old=deptRows.find(r=>r.site===site&&r.name===oldName);
    if(exists){if(old){const {error}=await sb.from('erp_departments').delete().eq('site',site).eq('name',oldName);if(error)console.warn('빈 부서 지우기 실패',error)}}
    else if(old){const {error}=await sb.from('erp_departments').update({name:newName}).eq('site',site).eq('name',oldName);if(error)console.warn('부서 표 이름 변경 실패',error)}
    else{const {error}=await sb.from('erp_departments').insert({site,name:newName,parent:site==='대한전선'?deptParent(site,oldName):null,sort_no:9999});if(error)console.warn(error)}}
  deptToast(`'${oldName}' → '${newName}' (${targets.length}명)`);
  await loadDepartments();render();
}

// ----- 엑셀 가져오기 -----
const IMPORT_FIELD_LABELS={site:'소속',name:'성명',gender:'성별',department:'부서',hourly_wage:'시급',resident_no:'주민번호',phone:'전화번호',address:'주소',hire_date:'입사일',termination_date:'퇴사일',bank:'은행',account_no:'계좌번호',account_holder:'예금주',interview_route:'면접경로',visa:'비자',tax_type:'공제구분',notes:'특이사항',doc_pledge_submitted:'서약서',doc_resume_submitted:'이력서'};
function cellText(v){
  if(v===null||v===undefined)return '';
  if(v instanceof Date)return v;
  if(typeof v==='object'){
    if(v.richText)return v.richText.map(x=>x.text).join('');
    if('result' in v)return cellText(v.result);
    if(v.text!==undefined)return cellText(v.text);
    if(v.hyperlink)return String(v.hyperlink);
    return '';
  }
  return v;
}
function normHeader(s){return String(s||'').replace(/\(.*?\)/g,'').replace(/\s+/g,'').trim()}
function toDateKey(v){
  if(v===null||v===undefined||v==='')return null;
  if(v instanceof Date&&!isNaN(v))return `${v.getUTCFullYear()}-${String(v.getUTCMonth()+1).padStart(2,'0')}-${String(v.getUTCDate()).padStart(2,'0')}`;
  if(typeof v==='number'&&v>20000&&v<80000){const d=new Date(Date.UTC(1899,11,30)+v*86400000);return toDateKey(d)}
  const m=String(v).trim().match(/^(\d{2,4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if(!m)return null;
  let y=Number(m[1]);if(y<100)y+=2000;
  const mo=Number(m[2]),d=Number(m[3]);const probe=new Date(y,mo-1,d);
  if(probe.getMonth()!==mo-1)return null;
  return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}
function digitsOf(v){return String(v||'').replace(/\D/g,'')}
function fmtPhone(v){const d=digitsOf(v);if(/^1\d{9}$/.test(d))return fmtPhone('0'+d);if(/^010\d{8}$/.test(d))return `${d.slice(0,3)}-${d.slice(3,7)}-${d.slice(7)}`;return String(v||'').trim()}
function fmtResident(v){const d=digitsOf(v);if(d.length===13)return `${d.slice(0,6)}-${d.slice(6)}`;return String(v||'').replace(/\s+/g,'').trim()}
function genderFromResident(v){const d=digitsOf(v);if(d.length<7)return null;const g=Number(d[6]);return [1,3,5,7].includes(g)?'남':[2,4,6,8].includes(g)?'여':null}
function boolCell(v){const s=String(v??'').trim();if(!s)return null;if(/^(o|○|●|y|yes|v|✓|✔|완료|제출|있음|true)$/i.test(s))return true;if(/^(x|×|n|no|미제출|없음|false)$/i.test(s))return false;return null}
const HEADER_MAP={'성명':'name','이름':'name','성별':'gender','성별/나이':'gender','소속':'site_or_dept','회사':'site','부서':'department','시급':'hourly_wage','주민번호':'resident_no','주민등록번호':'resident_no','전화번호':'phone','연락처':'phone','주소':'address','입사일':'hire_date','퇴사일':'termination_date','은행':'bank','계좌번호':'account_no','예금주':'account_holder','면접경로':'interview_route','비자':'visa','공제구분':'tax_type','4대보험/3.3%':'tax_type','서약서':'doc_pledge_submitted','이력서':'doc_resume_submitted','재직상태':'employment_status','비고':'note:비고','특이사항':'note:특이사항','소개비공제':'note:소개비 공제','퇴사사유':'note:퇴사사유','기숙사':'note:기숙사'};
async function parseImportWorkbook(file){
  const wb=new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  let sheets=wb.worksheets.filter(ws=>/재직|퇴사/.test(ws.name));
  if(!sheets.length)sheets=wb.worksheets.slice(0,1);
  const out=[];
  for(const ws of sheets){
    let headerRow=null,map={};
    for(let r=1;r<=Math.min(ws.rowCount,25)&&!headerRow;r++){
      const row=ws.getRow(r);const m={};
      row.eachCell({includeEmpty:false},(c,col)=>{const h=normHeader(cellText(c.value));if(HEADER_MAP[h])m[col]=HEADER_MAP[h]});
      if(Object.values(m).includes('name'))headerRow=r,map=m;
    }
    if(!headerRow)continue;
    const exitSheet=/퇴사/.test(ws.name);
    for(let r=headerRow+1;r<=ws.rowCount;r++){
      const row=ws.getRow(r);const rec={notes:[]};
      Object.entries(map).forEach(([col,key])=>{
        const raw=cellText(row.getCell(Number(col)).value);
        if(raw===''||raw===null)return;
        if(key.startsWith('note:')){const s=String(raw).trim();if(s)rec.notes.push(`${key.slice(5)}: ${s}`);return}
        rec[key]=raw;
      });
      const name=String(rec.name||'').trim();
      if(!name||name==='성명'||/합계|총\s*원|소계/.test(name))continue;
      out.push({sheet:ws.name,rowNo:r,exitSheet,rec});
    }
  }
  return out;
}
function normalizeImportRecord(item,defaultSite){
  const r=item.rec,o={};
  o.name=String(r.name).trim();
  const so=String(r.site_or_dept??'').trim();
  if(r.site&&COMPANIES.includes(String(r.site).trim()))o.site=String(r.site).trim();
  else if(COMPANIES.includes(so))o.site=so;
  else o.site=defaultSite;
  if(r.department!==undefined)o.department=String(r.department).trim()||null;
  else if(so&&!COMPANIES.includes(so))o.department=so;
  if(r.resident_no!==undefined)o.resident_no=fmtResident(r.resident_no)||null;
  const g=String(r.gender??'').trim();
  o.gender=/^(남|여)$/.test(g)?g:genderFromResident(o.resident_no)||undefined;
  if(r.hourly_wage!==undefined){const n=Number(String(r.hourly_wage).replace(/[^\d.]/g,''));if(n>0)o.hourly_wage=n}
  if(r.phone!==undefined)o.phone=fmtPhone(r.phone)||null;
  ['address','bank','account_no','account_holder','interview_route','visa'].forEach(k=>{if(r[k]!==undefined){const s=String(r[k]).trim();if(s)o[k]=s}});
  if(r.tax_type!==undefined&&['4대보험','3.3%'].includes(String(r.tax_type).trim()))o.tax_type=String(r.tax_type).trim();
  const hd=toDateKey(r.hire_date);if(hd)o.hire_date=hd;
  const td=toDateKey(r.termination_date);if(td)o.termination_date=td;
  if(docColumnsReady){const p=boolCell(r.doc_pledge_submitted),s=boolCell(r.doc_resume_submitted);if(p!==null)o.doc_pledge_submitted=p;if(s!==null)o.doc_resume_submitted=s}
  if(r.notes.length)o._notes=r.notes.join('\n');
  Object.keys(o).forEach(k=>o[k]===undefined&&delete o[k]);
  return o;
}
function findImportMatch(o,used){
  const pool=employees.filter(e=>siteOf(e)===o.site&&!used.has(e.id));
  const rd=digitsOf(o.resident_no);
  if(rd.length===13){const m=pool.find(e=>digitsOf(e.resident_no)===rd);if(m)return m}
  const same=pool.filter(e=>String(e.name||'').trim()===o.name);
  if(!same.length)return null;
  const pd=digitsOf(o.phone);
  if(pd){const m=same.find(e=>digitsOf(e.phone)===pd);if(m)return m}
  if(o.hire_date){const m=same.find(e=>e.hire_date===o.hire_date);if(m)return m}
  return same.length===1&&(!rd||!digitsOf(same[0].resident_no))?same[0]:null;
}
function sameValue(k,a,b){
  if(k==='hourly_wage')return Number(a||0)===Number(b||0);
  if(k==='phone'||k==='resident_no'||k==='account_no')return digitsOf(a)===digitsOf(b);
  if(k.startsWith('doc_'))return !!a===!!b;
  return String(a??'').trim()===String(b??'').trim();
}
function buildImportPlan(items,defaultSite){
  const used=new Set(),plan=[];
  for(const it of items){
    const o=normalizeImportRecord(it,defaultSite);
    const m=findImportMatch(o,used);
    if(!m){plan.push({kind:'new',o,it});continue}
    used.add(m.id);
    const changes={};
    Object.entries(o).forEach(([k,v])=>{if(k.startsWith('_')||k==='site')return;if(v===null||v==='')return;if(!sameValue(k,m[k],v))changes[k]=v});
    if(o._notes){const cur=String(m.notes||'');const add=o._notes.split('\n').filter(l=>!cur.includes(l.replace(/^[^:]+:\s*/,'')));if(add.length)changes.notes=(cur?cur+'\n':'')+add.join('\n')}
    plan.push({kind:Object.keys(changes).length?'update':'same',o,it,emp:m,changes});
  }
  return plan;
}
function renderImportPlan(plan){
  const n=k=>plan.filter(p=>p.kind===k).length;
  $('importSummary').innerHTML=`<span class="b ok">새 직원 ${n('new')}명</span><span class="b wt">수정 ${n('update')}명</span><span class="b gy">변경 없음 ${n('same')}명</span>`;
  show($('importSummary'),true);
  const fmt=(k,v)=>k.startsWith('doc_')?(v?'O':'X'):String(v??'');
  const rows=plan.filter(p=>p.kind!=='same').map(p=>{
    const detail=p.kind==='new'
      ?`${esc(p.o.department||'')} · 입사 ${esc(p.o.hire_date||'-')}${p.o.termination_date?` · 퇴사 ${esc(p.o.termination_date)}`:''}`
      :Object.entries(p.changes).map(([k,v])=>`<div><b>${esc(IMPORT_FIELD_LABELS[k]||k)}</b> ${esc(k==='notes'?'(내용 추가)':fmt(k,p.emp[k])||'빈칸')} → ${esc(k==='notes'?'':fmt(k,v))}</div>`).join('');
    return `<tr><td><span class="b ${p.kind==='new'?'ok':'wt'}">${p.kind==='new'?'신규':'수정'}</span></td><td>${esc(p.o.name)}</td><td>${esc(p.o.site)}</td><td>${esc(p.it.sheet)} ${p.it.rowNo}행</td><td class="import-detail">${detail}</td></tr>`;
  });
  $('importPreview').innerHTML=rows.length?`<div class="table-wrap"><table class="erp-table compact"><thead><tr><th>구분</th><th>성명</th><th>소속</th><th>엑셀 위치</th><th>내용</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`:'<div class="dash-empty">앱과 엑셀 내용이 같습니다. 바꿀 것이 없습니다.</div>';
  $('importApply').disabled=!rows.length;
}
async function onImportFile(){
  const f=$('importFile').files[0];importPlan=null;$('importApply').disabled=true;
  if(!f)return;
  $('importFileName').textContent=f.name;
  $('importPreview').innerHTML='<div class="dash-empty">엑셀을 읽는 중...</div>';
  try{
    if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 시도해주세요.');
    const items=await parseImportWorkbook(f);
    if(!items.length)throw new Error("'성명' 칸이 있는 표를 찾지 못했습니다.");
    importPlan=buildImportPlan(items,$('importSite').value);
    renderImportPlan(importPlan);
  }catch(e){$('importPreview').innerHTML=`<div class="error">${esc(e.message)}</div>`;show($('importSummary'),false)}
}
async function applyImport(){
  if(!importPlan)return;
  const todo=importPlan.filter(p=>p.kind!=='same');
  if(!todo.length||!confirm(`새 직원 ${todo.filter(p=>p.kind==='new').length}명 추가, ${todo.filter(p=>p.kind==='update').length}명 수정합니다. 진행할까요?`))return;
  const btn=$('importApply');btn.disabled=true;
  let ok=0;const fails=[];
  const {data:{user}}=await sb.auth.getUser();
  for(const p of todo){
    btn.textContent=`적용 중... ${ok+fails.length+1}/${todo.length}`;
    try{
      if(p.kind==='new'){
        const obj={...p.o};delete obj._notes;
        obj.id=crypto.randomUUID();obj.notes=p.o._notes||null;obj.created_by=user?.id||null;
        obj.employment_status=(obj.termination_date&&daysUntil(obj.termination_date)<=0)?'퇴사':'재직';
        const sched=obj.hire_date?buildStandardContractSchedule(obj.hire_date,obj.site):[];
        const sum=contractSummaryDates(sched);obj.contract_start_date=sum.start;obj.contract_end_date=sum.end;
        const {error}=await sb.from(EMP_TABLE).insert(obj);if(error)throw error;
        if(sched.length){const {error:hErr}=await sb.from(CONTRACT_TABLE).insert(sched.map(r=>({...r,employee_id:obj.id,status:'예정'})));if(hErr)console.warn('계약 이력 생성 실패',hErr)}
      }else{
        const ch={...p.changes};
        if('termination_date' in ch)ch.employment_status=daysUntil(ch.termination_date)<=0?'퇴사':'재직';
        const {error}=await sb.from(EMP_TABLE).update(ch).eq('id',p.emp.id);if(error)throw error;
      }
      ok++;
    }catch(e){fails.push(`${p.o.name}: ${e.message}`)}
  }
  btn.textContent='적용하기';
  await loadEmployees();
  alert(`완료: ${ok}건 적용${fails.length?`\n실패 ${fails.length}건\n${fails.slice(0,8).join('\n')}`:''}`);
  closeImport();
}
function openImport(){importPlan=null;$('importFile').value='';$('importFileName').textContent='선택된 파일 없음';$('importPreview').innerHTML='';show($('importSummary'),false);$('importApply').disabled=true;$('importSite').value=currentCompany!=='전체'?currentCompany:'대한전선';show($('importModal'),true)}
function closeImport(){show($('importModal'),false);importPlan=null}

function initErp(){
  document.querySelectorAll('#companyChips [data-company]').forEach(b=>b.onclick=()=>toggleCompanyChip(b.dataset.company));
  $('companySelect').onchange=e=>{if(e.target.value!=='__pick')setCompany(e.target.value)};
  $('appView').addEventListener('click',e=>{
    const cc=e.target.closest('[data-company-card]');if(cc){setCompany(cc.dataset.companyCard);if(!['직원','퇴사예정','퇴사자','만료예정'].includes(currentTab))goTab('직원');return}
    const cf=e.target.closest('[data-clear-filter]');if(cf){listFilter='';render();return}
    const go=e.target.closest('[data-goto]');if(go){listFilter=go.dataset.filter||'';goTab(go.dataset.goto);return}
    const emp=e.target.closest('[data-emp]');if(emp&&!e.target.closest('input,.settle-check')){openEdit(emp.dataset.emp);return}
  });
  $('docsTable').addEventListener('change',e=>{const c=e.target.closest('[data-doc]');if(c)toggleDoc(c.dataset.id,c.dataset.doc,c.checked)});
  $('docsOnlyMissing').onchange=renderDocsView;
  $('bulkIdBtn').onclick=openBulkId;$('bulkIdClose').onclick=$('bulkIdCancel').onclick=()=>show($('bulkIdModal'),false);$('bulkIdFiles').onchange=onBulkIdFiles;document.querySelectorAll('input[name="bulkKind"]').forEach(x=>x.onchange=()=>{if($('bulkIdFiles').files.length)onBulkIdFiles({target:$('bulkIdFiles')})});$('bulkIdGo').onclick=runBulkId;
  $('docsTable').addEventListener('click',e=>{const mb=e.target.closest('[data-docmenu]');if(mb){e.stopPropagation();openDocMenu(mb);return}const v=e.target.closest('[data-docview]');if(v)viewDocPhoto(v.dataset.id,v.dataset.docview)});
  $('docMenu').addEventListener('click',e=>{const b=e.target.closest('[data-act]');const m=$('docMenu');if(!b){if(e.target===m)closeDocMenu();return}const {id,kind}=m.dataset;closeDocMenu();
    if(kind==='contract'){const i=Number(id);if(b.dataset.act==='cam'||b.dataset.act==='pick')chPhotoPick(i,b.dataset.act==='cam');else if(b.dataset.act==='view')chPhotoView(i);return}
    if(b.dataset.act==='cam'||b.dataset.act==='pick')startDocShot(b.dataset.act,id,kind);else if(b.dataset.act==='view')viewDocPhoto(id,kind)});
  document.addEventListener('click',e=>{if(!e.target.closest('#docMenu')&&!e.target.closest('[data-docmenu]'))closeDocMenu()});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDocMenu()});
  $('docCamInput').onchange=onDocShotFile;$('docPickInput').onchange=onDocShotFile;
  $('site').addEventListener('change',updateContractRuleHelp);
  if($('importBtn'))$('importBtn').onclick=openImport;$('importClose').onclick=closeImport;$('importCancel').onclick=closeImport;
  $('importFile').onchange=onImportFile;$('importApply').onclick=applyImport;
  $('importSite').onchange=()=>{if($('importFile').files[0])onImportFile()};
  $('importModal').addEventListener('click',e=>{if(e.target===$('importModal'))closeImport()});
  updateHeader();
}

// ----- v002: 직원 목록 카드/표 전환 -----
function readPref(k,d){try{return localStorage.getItem(k)||d}catch(e){return d}}
function writePref(k,v){try{localStorage.setItem(k,v)}catch(e){}}
let listView=readPref('erp_list_view','card'), listSort='dept', showSum=readPref('erp_list_sum','0')==='1', lockedSite=null;
function residentInfo(v){const d=digitsOf(v);if(d.length<7)return {age:null,foreign:false};const c=Number(d[6]);const base=[1,2,5,6].includes(c)?1900:[3,4,7,8].includes(c)?2000:1800;return {age:today().getFullYear()-(base+Number(d.slice(0,2))),foreign:[5,6,7,8].includes(c)}}
function isForeign(e){return !!String(e.visa||'').trim()||residentInfo(e.resident_no).foreign}
// v009: 부서 표시 '산업전선/산전', 매니저는 항상 맨 위
function isManager(e){const d=String(e.department||'');return /매니저/.test(d)||(siteOf(e)==='대한전선'&&/사무/.test(d))} // v017: 대한전선은 사무도 맨 위 묶음
function topGroupName(e){return siteOf(e)==='대한전선'?'매니저/사무':'매니저'}
function deptLabel(e){const d=String(e.department||'').trim();if(siteOf(e)!=='대한전선')return d;const p=deptParent('대한전선',d);return d?(p?`${p}/${d}`:d):(p?`${p}/미지정`:'')}
function deptGroupLabel(e){if(isManager(e))return topGroupName(e);const l=deptLabel(e)||'부서 미지정';return currentCompany==='전체'?`${siteOf(e)} · ${l}`:l}
function deptSortKey(e){const d=siteOf(e)==='세원'?'':String(e.department||'').trim();const p=siteOf(e)==='대한전선'?deptParent('대한전선',d):'';const o=String(d?Math.min(deptOrder(siteOf(e),d),9999):9999).padStart(4,'0');return [isManager(e)?'0'+siteOf(e)+(/매니저/.test(String(e.department||''))?'a':'b'):'1',siteOf(e),p==='포장'?'2':'1',d?'0':'1',o,d].join('|')}
function sortPrefKey(){return 'erp_list_sort3_'+currentCompany}
function groupedByDept(a){return currentTab==='직원'&&listSort==='dept'&&!listFilter}
function bigGroupLabel(e){if(isManager(e))return currentCompany==='전체'&&siteOf(e)==='대한전선'?'대한전선 · 매니저/사무':topGroupName(e);const st=siteOf(e);if(st!=='대한전선')return st;const p=deptParent('대한전선',String(e.department||'').trim())||'산업전선';return currentCompany==='전체'?`대한전선 · ${p}`:p}
function subGroupLabel(e){if(isManager(e)||siteOf(e)==='세원')return '';return String(e.department||'').trim()||'부서 미지정'}
function withGroupHeads(a,row,head){if(!groupedByDept(a))return a.map(row).join('');const cb={},cs={};a.forEach(e=>{const b=bigGroupLabel(e),k=b+'|'+subGroupLabel(e);cb[b]=(cb[b]||0)+1;cs[k]=(cs[k]||0)+1});let out='',lb=null,ls=null,i=0;
  a.forEach(e=>{const b=bigGroupLabel(e),sg=subGroupLabel(e);if(b!==lb){out+=head(b,cb[b],'big');lb=b;ls=null}if(sg&&sg!==ls){out+=head(sg,cs[b+'|'+sg],'sub');ls=sg}out+=row(e,i++)});return out}
function sortList(a){
  if(currentTab==='퇴사자')return a; // 퇴사자는 항상 최근 퇴사일 순
  if(currentTab==='만료예정')return a; // v079: 근로계약 만료는 계약서 미작성 → 지난 사람 → 곧 끝나는 순
  listSort=readPref(sortPrefKey(),currentCompany==='세원'?'hire':'dept');
  if(listSort==='dept')return [...a].sort((x,y)=>deptSortKey(x).localeCompare(deptSortKey(y))||String(x.hire_date||'').localeCompare(String(y.hire_date||''))||x.name.localeCompare(y.name,'ko'));
  if(listSort==='name')return [...a].sort((x,y)=>x.name.localeCompare(y.name,'ko'));
  if(currentTab==='직원')return [...a].sort((x,y)=>String(x.hire_date||'9999').localeCompare(String(y.hire_date||'9999'))||x.name.localeCompare(y.name,'ko'));
  return a;
}
function rosterSummary(a){
  const n=k=>a.filter(k).length;
  const items=[[a.length,'인원',''],[`${n(e=>e.gender==='남')} / ${n(e=>e.gender==='여')}`,'남 / 여',''],[n(isForeign),'외국인',''],[n(e=>!String(e.account_no||'').trim()),'계좌 미기재','warn'],[n(e=>!String(e.resident_no||'').trim()),'주민번호 미기재','warn'],[n(e=>e.hire_date&&e.hire_date>localDateKey(today())),'입사 예정','']];
  return items.map(([v,l,c])=>`<div class="${c&&v>0?c:''}"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');
}
/* v065: 근로계약 만료 탭 표 보기 - 시급·전화번호 숨기고 계약종료일 + N일 남음 */
function expiryTab(){return currentTab==='만료예정'}
// v088: 대한전선 직원은 목록(카드·표·휴대폰)에서 시급 안 보임. 직원 상세창·엑셀은 그대로
const wageHidden=e=>siteOf(e)==='대한전선';
function rosterRows(a){
  const docBadge=(ok,t)=>`<span class="dk${ok?' o':''}" title="${t} ${ok?'완료':'미제출'}">${t==='기숙사 계약서'?'기숙사':t}</span>`;
  const desk=withGroupHeads(a,(e,i)=>{const r=residentInfo(e.resident_no),c=currentContractInfo(e),cd=contractDocStatus(e);
    const ctr=expiryTab()&&contractUnwritten(e)?UNWRITTEN_BADGE+' '+unwrittenPill(e,true):contractUnwritten(e)?listUnwrittenCell(e,c):(c.noEnd?`${esc(c.seq)}차 <span class="b gy" title="새 계약서는 작성했는데 계약 종료일이 비어 있습니다">종료일 미입력</span>`:c.days===null?'<span class="muted">없음</span>':expiryTab()?`${c.seq?esc(c.seq)+'차 ':''}<b>${esc(fmtDate(c.end))}</b>까지 <span class="b ${c.days<0?'no':c.days<=7?'wt':'gy'}">${c.days<0?Math.abs(c.days)+'일 지남':c.days===0?'오늘 만료':c.days+'일 남음'}</span>`:`${c.seq?esc(c.seq)+'차 ':''}<span class="b ${c.days<0?'no':c.days<=7?'wt':'gy'}">${c.days<0?Math.abs(c.days)+'일 지남':c.days+'일'}</span>`);
    const docs=docBadge(cd.ok,'계약서')+(docV8Ready()?docBadge(idDocOk(e),'신분증')+docBadge(bankDocOk(e),bankKind(e)||'통장사본')+(e.uses_dorm?docBadge(!!e.doc_dorm_submitted,'기숙사 계약서'):''):'')+(referralReady()&&referralsHostedBy(e).length?docBadge(!hostUnpaid(e),'소개비'):'');
    return `<tr data-emp="${esc(e.id)}"><td class="c">${i+1}</td><td>${isTerminated(e)?settleBox(e,true):''}<b class="${isTerminated(e)&&e.exit_settled?'settled-name':''}">${esc(e.name)}</b>${isForeign(e)?` <span class="b bl">${esc(String(e.visa||'').trim()||'외국인')}</span>`:''}${isExitScheduled(e)?' <span class="b no">퇴사예정</span>':''}</td><td class="c">${esc(e.gender||'-')}${r.age!==null?' / '+r.age:''}</td><td>${esc(siteOf(e))}</td><td>${esc(deptLabel(e))||'<span class="muted">미지정</span>'}</td><td class="r">${wageHidden(e)?'':e.hourly_wage?Number(e.hourly_wage).toLocaleString():'-'}</td><td>${esc(e.phone||'-')}</td><td>${esc(fmtDate(e.hire_date))}${isTerminated(e)?`<br><span class="exit-date-inline">퇴사 ${esc(fmtDate(e.termination_date))}</span>`:''}</td><td>${esc(tenureLabel(e.hire_date).replace(/^근속\s*/,''))}</td><td>${ctr}</td><td class="c">${String(e.account_no||'').trim()?`${esc(e.bank||'')} ✓`:'<span class="b no">미기재</span>'}</td><td class="c">${docs}</td><td class="note" title="${esc(e.notes||'')}">${esc(String(e.notes||'').split('\n')[0].replace(/^(비고|특이사항):\s*/,''))}</td></tr>`},(g,n,l)=>`<tr class="grp-row ${l}"><td colspan="13">${esc(g)} <span>${n}명</span></td></tr>`);
  const mob=withGroupHeads(a,(e,i)=>{const r=residentInfo(e.resident_no),c=currentContractInfo(e);
    return `<div class="mrow" data-emp="${esc(e.id)}"><div>${isTerminated(e)?settleBox(e,true):''}<b class="${isTerminated(e)&&e.exit_settled?'settled-name':''}">${i+1}. ${esc(e.name)}</b> <small>${esc(e.gender||'')}${r.age!==null?' '+r.age+'세':''} · ${esc(deptLabel(e)||'미지정')}${currentCompany==='전체'?' · '+esc(siteOf(e)):''}</small></div><div class="rt">${expiryTab()&&contractUnwritten(e)?UNWRITTEN_BADGE+' '+unwrittenPill(e):contractUnwritten(e)?listUnwrittenCell(e,c):c.noEnd?`<small>${esc(c.seq)}차</small> <span class="b gy">종료일 미입력</span>`:c.days===null?'':expiryTab()?`<small>${c.seq?esc(c.seq)+'차 ':''}${esc(fmtDate(c.end))}까지</small> <span class="b ${c.days<0?'no':c.days<=7?'wt':'gy'}">${c.days<0?Math.abs(c.days)+'일 지남':c.days===0?'오늘 만료':c.days+'일 남음'}</span>`:`<small>${c.seq?esc(c.seq)+'차':''}</small> <span class="b ${c.days<0?'no':c.days<=7?'wt':'gy'}">${c.days<0?'지남':c.days+'일'}</span>`}</div><div><small>입사 ${esc(fmtDate(e.hire_date))}${isTerminated(e)?` → <span class="exit-date-inline">퇴사 ${esc(fmtDate(e.termination_date))}</span>`:''} · ${esc(tenureLabel(e.hire_date).replace(/^근속\s*/,''))}${e.hourly_wage&&!expiryTab()&&!wageHidden(e)?' · '+Number(e.hourly_wage).toLocaleString()+'원':''}</small></div><div class="rt">${hostUnpaid(e)?'<span class="b no">소개비 미지급</span> ':referralReady()&&referralsHostedBy(e).some(referralPending)?'<span class="b gy">소개비 예정</span> ':''}${String(e.account_no||'').trim()?'':'<span class="b no">계좌 없음</span>'}</div></div>`},(g,n,l)=>`<div class="grp-head ${l}">${esc(g)} <span>${n}명</span></div>`);
  return {desk,mob};
}
function renderEmployeeList(a){
  const table=listView==='table';
  document.querySelectorAll('#viewToggle [data-view]').forEach(b=>b.classList.toggle('on',b.dataset.view===listView));
  if($('listSort'))$('listSort').value=listSort;
  show($('listSort'),currentTab!=='퇴사자');
  show($('employeeList'),!table);show($('rosterArea'),table);$('rosterArea').classList.toggle('one-company',currentCompany!=='전체');$('rosterArea').classList.toggle('expiry-view',expiryTab());$('rosterArea').classList.toggle('no-wage',currentCompany==='대한전선'||(companyPick.length===1&&companyPick[0]==='대한전선'));{const th=document.querySelector('#rosterArea .roster th:nth-child(10)');if(th)th.textContent=expiryTab()?'계약종료일 / 남은 날':'근로계약'}show($('rosterSum'),table&&showSum);show($('sumToggle'),table);$('sumToggle').textContent=showSum?'요약 숨기기 ▴':'요약 보기 ▾';
  if(!a.length){if(table){$('rosterBody').innerHTML='<tr><td colspan="13" class="dash-empty">표시할 직원이 없습니다.</td></tr>';$('rosterMobile').innerHTML='<div class="empty">표시할 직원이 없습니다.</div>';$('rosterSum').innerHTML=rosterSummary(a)}else $('employeeList').innerHTML='<div class="empty">표시할 직원이 없습니다.</div>';return}
  if(table){const r=rosterRows(a);$('rosterSum').innerHTML=rosterSummary(a);$('rosterBody').innerHTML=r.desk;$('rosterMobile').innerHTML=r.mob;return}
  $('employeeList').innerHTML=withGroupHeads(a,e=>cardHtml(e),(g,n,l)=>`<div class="grp-head ${l}">${esc(g)} <span>${n}명</span></div>`);
  document.querySelectorAll('.emp-card').forEach(x=>x.onclick=ev=>{if(ev.target.closest('.settle-check'))return;openEdit(x.dataset.id)});
}
function settleReady(){return !employees.length||Object.prototype.hasOwnProperty.call(employees[0],'exit_settled')}
function settleBox(e,small){if(!settleReady())return '';return `<label class="settle-check${small?' sm':''}" title="정산완료나면 체크"><input type="checkbox" data-settle="${esc(e.id)}" ${e.exit_settled?'checked':''}>${small?'':' 정산완료'}</label>`}
function fillExitMonths(){const sel=$('exitMonth');if(!sel)return;const show_=currentTab==='퇴사자';show(sel,show_);if(!show_)return;const cur=sel.value;const ms=[...new Set(employees.filter(isTerminated).filter(inCompany).map(e=>String(e.termination_date||'').slice(0,7)).filter(Boolean))].sort().reverse();sel.innerHTML='<option value="">퇴사 월: 전체</option>'+ms.map(m=>`<option value="${m}">${m.slice(0,4)}년 ${Number(m.slice(5))}월 (${employees.filter(isTerminated).filter(inCompany).filter(e=>String(e.termination_date||'').startsWith(m)).length}명)</option>`).join('');sel.value=ms.includes(cur)?cur:''}
async function toggleSettle(id,on){const {error}=await sb.from(EMP_TABLE).update({exit_settled:on}).eq('id',id);if(error){alert('저장 실패: '+error.message);render();return}const e=employees.find(x=>x.id===id);if(e)e.exit_settled=on;render()}
function initListView(){
  $('exitMonth').onchange=render;
  $('employeeSection').addEventListener('change',e=>{const c=e.target.closest('[data-settle]');if(c)toggleSettle(c.dataset.settle,c.checked)});
  $('viewToggle').addEventListener('click',e=>{const b=e.target.closest('[data-view]');if(!b)return;listView=b.dataset.view;writePref('erp_list_view',listView);render()});
  $('listSort').onchange=e=>{listSort=e.target.value;writePref(sortPrefKey(),listSort);render()};
  $('sumToggle').onclick=()=>{showSum=!showSum;writePref('erp_list_sum',showSum?'1':'0');render()};
}
// ----- v003: 회사 전용 계정 (erp_user_access.allowed_site) -----
async function loadAccess(user){
  lockedSite=null;
  try{const {data,error}=await sb.from('erp_user_access').select('allowed_site').eq('user_id',user.id);if(!error&&data&&data[0]&&COMPANIES.includes(data[0].allowed_site))lockedSite=data[0].allowed_site}catch(e){}
  applyAccess();
}
function applyAccess(){
  document.body.classList.toggle('site-locked',!!lockedSite);
  if(!lockedSite)return;
  currentCompany=lockedSite;
  const keep=(sel,extra=[])=>{const el=$(sel);if(!el)return;[...el.options].forEach(o=>{if(o.value!==lockedSite&&!extra.includes(o.value))o.remove()});el.value=lockedSite};
  keep('companySelect');keep('site');keep('importSite');keep('calendarEventSite',['전체']);
  document.querySelectorAll('[data-company-card]').forEach(c=>show(c,c.dataset.companyCard===lockedSite));
  const p=document.querySelector('.erp-brand p');if(p)p.textContent=`${lockedSite} 전용 계정`;
  updateHeader();
}
// ----- v006: 연차현황 카드/표 전환 -----
let leaveView=readPref('erp_leave_view','card');
function renderLeaveTable(rows){
  document.querySelectorAll('#leaveViewToggle [data-view]').forEach(b=>b.classList.toggle('on',b.dataset.view===leaveView));
  if(leaveView!=='table')return;
  const list=sortLeaveList(rows.map(e=>({e,i:annualLeaveInfoForEmployee(e)})));
  if(!list.length){$('leaveHistoryList').innerHTML='<div class="empty">표시할 직원이 없습니다.</div>';return}
  const d=v=>esc(formatLeaveDays(Math.round(Number(v||0)*10)/10));
  const remCls=r=>r<0?'no':r<=1?'wt':'ok';
  const both=currentCompany==='전체';
  const desk=list.map(({e,i},n)=>`<tr data-leave-employee-id="${esc(e.id)}"><td class="c">${n+1}</td><td><b>${esc(e.name)}</b></td>${both?`<td>${esc(siteOf(e))}</td>`:''}<td>${esc(e.department||'')||'<span class="muted">미지정</span>'}</td><td>${esc(fmtDate(e.hire_date))}</td><td class="period">${esc(i.periodStart||'-')} ~ ${esc(i.periodEnd||'-')}</td><td class="r">${d(i.granted)}${i.carryover>0?` <small class="muted">+이월 ${d(i.carryover)}</small>`:''}</td><td class="r">${d(i.used)}</td><td class="r"><span class="b ${remCls(i.remaining)}">${d(i.remaining)}</span></td></tr>`).join('');
  const mob=list.map(({e,i})=>`<div class="lrow" data-leave-employee-id="${esc(e.id)}"><div class="ln"><b>${esc(e.name)}</b><small>${esc(deptLabel(e)||'미지정')}${both?' · '+esc(siteOf(e)):''}</small></div><div class="lv"><span><em>발생</em>${d(i.totalAvailable)}</span><span><em>사용</em>${d(i.used)}</span><span class="rem ${remCls(i.remaining)}"><em>잔여</em>${d(i.remaining)}</span></div></div>`).join('');
  const th=(k,label,cls='')=>`<th class="lsort${cls?' '+cls:''}${leaveSort.key===k?' on':''}" data-lsort="${k}">${label}<i class="si${leaveSort.key===k?' '+leaveSort.dir:''}"><b>▲</b><b>▼</b></i></th>`;
  const mSel=`<div class="lsort-m"><label>정렬<select id="leaveSortMobile"><option value="">기본 순서</option>${Object.entries(LEAVE_SORT_LABEL).filter(([k])=>both||k!=='site').map(([k,l])=>['asc','desc'].map(d=>`<option value="${k}:${d}" ${leaveSort.key===k&&leaveSort.dir===d?'selected':''}>${l} ${LEAVE_SORT_DIR[k]?.[d]||(d==='asc'?'오름차순':'내림차순')}</option>`).join('')).join('')}</select></label></div>`;
  $('leaveHistoryList').innerHTML=`<div class="roster leave-roster"><table><thead><tr><th>No.</th>${th('name','성명')}${both?th('site','소속'):''}${th('dept','부서')}${th('hire','입사일')}${th('period','현재 연차기간')}${th('granted','발생','r')}${th('used','사용','r')}${th('remaining','잔여','r')}</tr></thead><tbody>${desk}</tbody></table></div><div class="lmlist">${mSel}${mob}</div>`;
}
// v086: 연차현황 표 머리글 누르면 정렬 (한 번 오름차순, 다시 누르면 내림차순)
const LEAVE_SORT_LABEL={name:'성명',site:'소속',dept:'부서',hire:'입사일',period:'연차기간',granted:'발생',used:'사용',remaining:'잔여'};
const LEAVE_SORT_DIR={hire:{asc:'빠른순',desc:'늦은순'},period:{asc:'빠른순',desc:'늦은순'},granted:{asc:'적은순',desc:'많은순'},used:{asc:'적은순',desc:'많은순'},remaining:{asc:'적은순',desc:'많은순'}};
let leaveSort=(()=>{const [k,d]=String(readPref('erp_leave_sort','')).split(':');return LEAVE_SORT_LABEL[k]?{key:k,dir:d==='desc'?'desc':'asc'}:{key:'',dir:'asc'}})();
function sortLeaveList(list){
  const k=leaveSort.key;if(!k)return list;
  const val=({e,i})=>k==='name'?String(e.name||''):k==='site'?siteOf(e):k==='dept'?String(e.department||''):k==='hire'?String(e.hire_date||''):k==='period'?String(i.periodStart||''):Number(i[k]||0);
  const num=['granted','used','remaining'].includes(k),m=leaveSort.dir==='desc'?-1:1;
  return list.slice().sort((a,b)=>{const x=val(a),y=val(b);
    if(!num){if(!x&&y)return 1;if(x&&!y)return -1} // 빈 값은 항상 맨 뒤
    const c=num?x-y:String(x).localeCompare(String(y),'ko');return c*m||String(a.e.name||'').localeCompare(String(b.e.name||''),'ko')});
}
function setLeaveSort(k,d){leaveSort=k?{key:k,dir:d}:{key:'',dir:'asc'};writePref('erp_leave_sort',k?`${k}:${d}`:'');renderAnnualLeaveHistory()}
function initLeaveView(){
  $('leaveExportBtn')?.addEventListener('click',exportLeaveExcel);
  $('leaveViewToggle').addEventListener('click',e=>{const b=e.target.closest('[data-view]');if(!b)return;leaveView=b.dataset.view;writePref('erp_leave_view',leaveView);renderAnnualLeaveHistory()});
  $('leaveHistoryList').addEventListener('click',e=>{const h=e.target.closest('[data-lsort]');if(!h)return;const k=h.dataset.lsort;setLeaveSort(k,leaveSort.key===k&&leaveSort.dir==='asc'?'desc':'asc')});
  $('leaveHistoryList').addEventListener('change',e=>{if(e.target.id!=='leaveSortMobile')return;const [k,d]=e.target.value.split(':');setLeaveSort(k||'',d||'asc')});
}
// ===== v207: 직원 상세 탭 화면 · 서류 사진(통장·근로계약서·기숙사 계약서) · 옷 사이즈 빠른 입력 =====
let chDocReady=null;
function empPane(name){if(name==='docs'&&typeof empDocRender==='function')empDocRender();document.querySelectorAll('#empTabs [data-pane]').forEach(b=>b.classList.toggle('on',b.dataset.pane===name));document.querySelectorAll('#employeeForm .emp-pane').forEach(p=>show(p,p.dataset.pane===name));const c=document.querySelector('#modal .modal-card');if(c)c.scrollTop=0}
function empHeadFill(){
  const nm=$('name').value.trim(),site=$('site').value,dept=$('department').value.trim(),hire=$('hireDate').value;
  $('modalTitle').textContent=nm||(currentEmployee?'직원 상세':'새 직원');
  $('empHeadSub').textContent=[site,dept,hire?'입사 '+hire:''].filter(Boolean).join(' · ');
  const ph=currentEmployee?.photo_url||'';$('empHeadPhoto').innerHTML=ph?`<img src="${esc(ph)}" alt="">`:'사진';
}
function empCurContractIndex(){const rows=contractHistory||[];if(!rows.length)return -1;const tk=localDateKey(new Date());
  let i=rows.findIndex(r=>r.contract_start_date&&r.contract_start_date<=tk&&(!r.contract_end_date||r.contract_end_date>=tk));
  if(i<0)i=rows.findIndex(r=>r.contract_end_date&&r.contract_end_date>=tk);if(i<0)i=rows.length-1;return i}
// v211: 다음 차수 하나 추가(정해진 계약 일정에 있으면 그 날짜, 없으면 앞 차수 끝 다음 날부터)하고 바로 카메라
function empAddNextContract(){
  if(!$('empId').value)return alert('직원을 먼저 저장한 뒤 계약서 사진을 넣어주세요.');
  contractHistory=collectContractHistory().map((r,k)=>({...contractHistory[k],...r}));
  const last=contractHistory.at(-1),next=Math.max(0,...contractHistory.map(x=>Number(x.sequence_no)||0))+1;
  const std=buildStandardContractSchedule($('hireDate').value).find(x=>x.sequence_no===next);
  const start=last?.contract_end_date?addDaysISO(last.contract_end_date,1):'';
  contractHistory.push(std&&(!start||std.contract_start_date===start)?{...std}:{sequence_no:next,contract_kind:'추가 계약',contract_start_date:start,contract_end_date:'',actual_write_date:null,memo:null});
  if(chFold)chFold.set(String(next),true);
  renderContractHistory();
  chPhotoPick(contractHistory.length-1,true);
}
function empDocRender(){
  const box=$('empDocTiles');if(!box)return;
  const e=currentEmployee,saved=!!(e&&e.id),ready=docPhotoReady();
  const tile=(key,label,has,status,extra='')=>`<div class="emp-tile" data-tile="${key}"><div class="emp-tile-h"><b>${esc(label)}</b><span class="b ${has?'ok':'no'}">${esc(status)}</span></div>${extra}
    <button type="button" class="emp-thumb${has?' ok':''}" data-tile-view="${key}" ${has?'':'disabled'}>${has?'사진 보기':'없음'}</button>
    <div class="emp-tile-btns"><button type="button" class="primary" data-tile-cam="${key}">📷 찍기</button><button type="button" class="ghost" data-tile-pick="${key}">첨부</button>${has&&saved?smsTileBtn(e,key):''}</div>${has&&saved?smsTileSent(e,key):''}</div>`;
  let html='';
  if(saved&&ready)html+=tile('bank','통장사본',docHasPhoto(e,'bank'),docHasPhoto(e,'bank')?'있음':'없음');
  // v211: 근로계약서는 1차·2차·3차… 차수마다 따로 보여 주고 바로 찍기, 맨 아래 '다음 차수 추가하고 찍기'
  const ci=empCurContractIndex();
  (contractHistory||[]).forEach((cr,i)=>{const has=!!cr.doc_path,done=!!cr.actual_write_date,seq=cr.sequence_no||i+1;
    const per=cr.contract_start_date||cr.contract_end_date?`<span class="emp-tile-per">${esc(fmtDate(cr.contract_start_date)||'?')} ~ ${esc(fmtDate(cr.contract_end_date)||'?')}${i===ci?' · <b>지금</b>':''}${cr.id?'':' · <em>저장 전</em>'}</span>`:(cr.id?'':'<span class="emp-tile-per"><em>저장 전</em></span>');
    html+=tile('contract:'+i,`${seq}차 근로계약서`,has,has?'사진 있음':done?'작성완료':'없음',per)});
  if(saved){const nx=Math.max(0,...(contractHistory||[]).map(x=>Number(x.sequence_no)||0))+1;
    html+=`<button type="button" class="emp-next-contract" data-next-contract>＋ 다음 차수(${nx}차) 추가하고 찍기</button>`;
    if((contractHistory||[]).some(x=>!x.id))html+=`<p class="emp-next-note">새로 추가한 차수는 맨 위 「저장」을 눌러야 남습니다.</p>`}
  if(saved&&ready&&$('usesDorm')?.checked&&Object.prototype.hasOwnProperty.call(e,'dorm_doc_path'))html+=tile('dorm','기숙사 계약서',docHasPhoto(e,'dorm'),docHasPhoto(e,'dorm')?'있음':'없음');
  box.innerHTML=html;
  const miss=saved?missingDocs(e).length:0;const bd=$('empDocBadge');bd.textContent=miss;show(bd,miss>0);
}
async function chDocCheck(){if(chDocReady!==null)return chDocReady;const {error}=await sb.from(CONTRACT_TABLE).select('doc_path').limit(1);chDocReady=!error;return chDocReady}
let chPhotoIdx=null;
function chPhotoPick(i,cam){chPhotoIdx=i;const inp=$(cam?'chCamInput':'chPickInput');inp.value='';inp.click()}
async function chPhotoFile(ev){const f=ev.target.files[0];const i=chPhotoIdx;chPhotoIdx=null;if(!f||i===null)return;
  if(!/^image\//.test(f.type||'image/'))return alert('사진 파일만 넣을 수 있습니다.');
  if(!(await chDocCheck()))return alert('근로계약서 사진을 넣으려면 v207 SQL을 먼저 실행해야 합니다.');
  const empId=$('empId').value;if(!empId)return alert('직원을 먼저 저장한 뒤 계약서 사진을 넣어주세요.');
  contractHistory=collectContractHistory().map((r,k)=>({...contractHistory[k],...r}));const r=contractHistory[i];if(!r)return;
  try{const blob=await compressImage(f);const path=`${empId}/contract-${r.sequence_no||i+1}-${Date.now()}.jpg`;
    const {error}=await sb.storage.from(PRIVATE_BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false});if(error)throw error;
    r.doc_path=path;if(!r.actual_write_date)r.actual_write_date=localDateKey(new Date());
    if(r.id){const {error:ue}=await sb.from(CONTRACT_TABLE).update({doc_path:path,actual_write_date:r.actual_write_date,status:'작성완료',updated_at:new Date().toISOString()}).eq('id',r.id);if(ue)throw ue}
    if(chFold)chFold.set(String(r.sequence_no||i+1),true);renderContractHistory();
    const rc=contractRowsByEmployee.get(String(empId));if(rc){const m=rc.find(x=>Number(x.sequence_no)===Number(r.sequence_no));if(m){m.actual_write_date=r.actual_write_date;m.doc_path=path}}
  }catch(err){alert('계약서 사진을 올리지 못했습니다: '+(err.message||err))}}
async function chPhotoView(i){const r=contractHistory[i];if(!r?.doc_path)return;const {data,error}=await sb.storage.from(PRIVATE_BUCKET).createSignedUrl(r.doc_path,600);if(error)return alert('사진을 열지 못했습니다: '+error.message);
  const nm=$('name').value||'직원';openImageViewerUrl(data.signedUrl,`${nm} ${r.sequence_no||i+1}차 근로계약서`,`${nm}_${r.sequence_no||i+1}차_근로계약서.jpg`)}
const SIZE_CHIPS={empSizeTop:['90','95','100','105','110','115','120'],empSizeBottom:['28','30','32','34','36','38','40'],empSizeShoe:['240','250','255','260','265','270','275','280','290']};
let sizeFocus='empSizeTop';
function sizeChipsDraw(){const box=$('empSizeChips');if(!box)return;const cur=$(sizeFocus).value.trim();box.innerHTML=SIZE_CHIPS[sizeFocus].map(v=>`<button type="button" class="size-chip${v===cur?' on':''}" data-size-chip="${v}">${v}</button>`).join('')}
function empModalOpened(){empPane('basic');empHeadFill();empDocRender();sizeFocus='empSizeTop';sizeChipsDraw();chDocCheck()}
function initEmpModal(){
  $('empTabs').addEventListener('click',e=>{const b=e.target.closest('[data-pane]');if(b)empPane(b.dataset.pane)});
  // 저장: 필수 칸이 다른 탭에 숨어 있으면 기본 탭을 먼저 보여줌
  $('empSaveTop').addEventListener('click',()=>{if(!$('employeeForm').checkValidity())empPane('basic')});
  ['name','site','department','hireDate'].forEach(id=>$(id).addEventListener('input',empHeadFill));$('site').addEventListener('change',empHeadFill);
  $('usesDorm')?.addEventListener('change',empDocRender);
  const sb2=$('empSizeBox');if(sb2&&!$('empSizeChips')){const d=document.createElement('div');d.id='empSizeChips';d.className='size-chips';sb2.appendChild(d)}
  ['empSizeTop','empSizeBottom','empSizeShoe'].forEach(id=>{$(id).addEventListener('focus',()=>{sizeFocus=id;sizeChipsDraw()});$(id).addEventListener('input',sizeChipsDraw)});
  $('empSizeBox').addEventListener('click',e=>{const c=e.target.closest('[data-size-chip]');if(!c)return;$(sizeFocus).value=c.dataset.sizeChip;sizeChipsDraw()});
  ['chCamInput','chPickInput'].forEach(id=>{if(!$(id)){const inp=document.createElement('input');inp.type='file';inp.accept='image/*';inp.id=id;inp.className='hidden';if(id==='chCamInput')inp.setAttribute('capture','environment');document.body.appendChild(inp)}$(id).addEventListener('change',chPhotoFile)});
  $('contractHistoryList').addEventListener('click',e=>{const c=e.target.closest('[data-ch-cam]');if(c){e.stopPropagation();openContractPhotoMenu(c,Number(c.dataset.chCam));return}const v=e.target.closest('[data-ch-view]');if(v)chPhotoView(Number(v.dataset.chView))});
  $('empDocTiles').addEventListener('click',e=>{if(e.target.closest('[data-next-contract]'))return empAddNextContract();const b=e.target.closest('[data-tile-cam],[data-tile-pick],[data-tile-view]');if(!b)return;
    const key=b.dataset.tileCam||b.dataset.tilePick||b.dataset.tileView,cam=!!b.dataset.tileCam,view=!!b.dataset.tileView;
    if(key.startsWith('contract')){const i=key.includes(':')?Number(key.split(':')[1]):empCurContractIndex();if(!(i>=0)||!contractHistory[i])return;return view?chPhotoView(i):chPhotoPick(i,cam)}
    const id=currentEmployee?.id;if(!id)return alert('직원을 먼저 저장해주세요.');
    if(view)return viewDocPhoto(id,key);startDocShot(cam?'cam':'pick',id,key)});
}
function render(){updateHeader();if(currentTab==='달력'){renderCalendar();return}if(currentTab==='연차현황'){renderAnnualLeaveHistory();return}setCalendarMode(false);show($('annualLeaveHistoryView'),false);updateNavDocCount();if(currentTab==='대시보드'){renderDashboard();return}if(currentTab==='서류'){renderDocsView();return}if(currentTab==='부서'){renderDeptView();return}if(currentTab==='계정'){renderAccountsView();return}if(currentTab==='연동'){renderLinkView();return}if(currentTab==='피복'){renderUniformView();return}if(currentTab==='서명'){renderSignView();return}if(currentTab==='락커'){renderLockerView();return}if(currentTab==='기숙사'){renderDormView();return}if(currentTab==='서식'){renderFormsView();return}if(currentTab==='면접'){renderInterviewView();return}if(currentTab==='공문'){renderNoticeView();return}if(currentTab==='식비'){renderMealView();return}if(currentTab==='급여'){renderPayView();return}if(isSwTab()){renderSwView();return}if(gbIsTab(currentTab)){renderGbView();return}if(smIsTab()){renderSmView();return}if(cjIsTab()){renderCjView();return}const active=employees.filter(e=>!isTerminated(e)); $('countActive').textContent=active.length; $('countSewon').textContent=active.filter(e=>siteOf(e)==='세원').length; $('countDaehan').textContent=active.filter(e=>siteOf(e)==='대한전선').length; [['삼우1공장','countSamwoo1'],['삼우2공장','countSamwoo2'],['충주','countChungju'],['석문','countSeokmun']].forEach(([c,id])=>{if($(id))$(id).textContent=active.filter(e=>siteOf(e)===c).length}); $('countExpiring').textContent=active.filter(inCompany).filter(isExpiring).length; $('countExitScheduled').textContent=employees.filter(inCompany).filter(isExitScheduled).length; fillExitMonths();const a=filtered(); $('listTitle').innerHTML=`${esc(companyLabel())} · ${esc(listFilter?LIST_FILTER_LABEL[listFilter]:tabLabel())} · ${a.length}명${listFilter?' <button type="button" class="filter-chip" data-clear-filter>조건 풀기 ✕</button>':''}`; renderEmployeeList(sortList(a))}
function cardHtml(e){
  const mainPhoto=e.photo_url||'';
  const photo=mainPhoto
    ?`<img class="emp-photo" src="${esc(mainPhoto)}" onerror="this.outerHTML='<div class=\'emp-photo\'>사진 없음</div>'">`
    :'<div class="emp-photo">사진 없음</div>';

  const badges=currentCompany==='전체'?[`<span class="badge${siteOf(e)==='대한전선'?' site-daehan':''}">${esc(siteOf(e))}</span>`]:[];
  if(String(e.visa||'').trim())badges.push(`<span class="badge visa-badge">${esc(e.visa)}</span>`);

  const contractInfo=currentContractInfo(e);
  if(isExpiring(e)){
    const d=contractInfo.days;
    const label=d<0?`만료 ${Math.abs(d)}일 지남`:d===0?'오늘 만료':`만료 ${d}일 남음`;
    badges.push(`<span class="badge ${d<0?'expired':'warn'}">${label}</span>`);
  }
  if(expiryTab()&&contractUnwritten(e)){const u=unwrittenSince(e);badges.push(`<span class="badge expired">계약서 미작성${u.kind==='만료'&&u.days>0?` · 만료 ${u.days}일 지남`:''}</span>`)} // v079, v120
  if(isExitScheduled(e))badges.push(`<span class="badge exit-scheduled">퇴사 ${daysUntil(e.termination_date)}일 남음</span>`);
  if(isTerminated(e))badges.push('<span class="badge term">퇴사</span>');
  {const hs=referralReady()&&!isTerminated(e)?referralsHostedBy(e):[];const un=hs.filter(referralUnpaid),pe=hs.filter(referralPending);
   if(un.length)badges.push(`<span class="badge expired" title="소개비 미지급">소개비 미지급 · ${esc(un.map(r=>referralItemLabel(e,r)).join(', '))}</span>`);
   pe.forEach(r=>badges.push(`<span class="badge" title="입사 3개월 후 지급">소개비 ${esc(mdLabel(referralDue(r)))} 지급 예정 · ${esc(referralItemLabel(e,r))}</span>`))}

  const contact=e.phone||e.address||'-';
  const wage=e.hourly_wage&&!wageHidden(e)?` · 시급 ${Number(e.hourly_wage).toLocaleString()}원`:'';
  const detail=deptLabel(e)||(e.visa?`비자 ${e.visa}`:'-');
  const contractClass=contractInfo.days===null?'none':contractInfo.days<0?'overdue':contractInfo.days<=7?'soon':'normal';

  return `<article class="emp-card" data-id="${e.id}">
    ${photo}
    <div class="emp-info">
      <div>${badges.join('')}</div>
      <h3 class="${isTerminated(e)&&e.exit_settled?'settled-name':''}">${esc(e.name)}</h3>
      <p>${esc(detail)}${wage}</p>
      <p>${esc(contact)}</p>
      <p>입사 ${fmtDate(e.hire_date)}${isTerminated(e)?` → <b class="exit-date-inline">퇴사 ${fmtDate(e.termination_date)}</b>`:''}</p>
      ${isTerminated(e)?settleBox(e):''}
      ${isExitScheduled(e)?`<p class="exit-date">퇴사예정 ${fmtDate(e.termination_date)}</p>`:''}
    </div>
    <div class="emp-card-summary">
      <div class="summary-line tenure">${esc(tenureLabel(e.hire_date).replace(/^근속\s*/,''))}</div>
      <div class="summary-line contract ${contractClass}">${esc(expiryTab()&&contractUnwritten(e)&&unwrittenSince(e).kind==='만료'?`만료 ${mdLabel(unwrittenSince(e).base)}`:contractCountdownLabel(e).replace(/\s*계약\s*/g,' ').replace(/\s+/g,' ').trim())}</div>
    </div>
  </article>`;
}

function isoParts(s){const m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?{y:+m[1],m:+m[2],d:+m[3]}:null}
function isoFromUTCDate(d){return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`}
function addDaysISO(s,n){const p=isoParts(s);if(!p)return '';const d=new Date(Date.UTC(p.y,p.m-1,p.d+n));return isoFromUTCDate(d)}
function addMonthsISO(s,n){const p=isoParts(s);if(!p)return '';const targetMonth=p.m-1+n;const first=new Date(Date.UTC(p.y,targetMonth,1));const lastDay=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();const d=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(p.d,lastDay)));return isoFromUTCDate(d)}
function addYearsISO(s,n){const p=isoParts(s);if(!p)return '';const y=p.y+n;const lastDay=new Date(Date.UTC(y,p.m,0)).getUTCDate();const d=new Date(Date.UTC(y,p.m-1,Math.min(p.d,lastDay)));return isoFromUTCDate(d)}
function monthFirstSite(site){return !!site&&site!=='세원'} // v207: 세원만 1주로 시작, 나머지 회사는 1개월로 시작
function buildStandardContractSchedule(hire,site=$('site')?.value){
  if(!isoParts(hire))return [];
  if(monthFirstSite(site)){
    // 대한전선: 1개월 → 1개월 → 1개월 → 9개월 (입사일 기준 총 1년)
    const ends=[addDaysISO(addMonthsISO(hire,1),-1),addDaysISO(addMonthsISO(hire,2),-1),addDaysISO(addMonthsISO(hire,3),-1),addDaysISO(addYearsISO(hire,1),-1)];
    const kinds=['1개월 계약','1개월 계약','1개월 계약','9개월 계약 (1년 채움)'];
    return ends.map((end,i)=>({sequence_no:i+1,contract_kind:kinds[i],contract_start_date:i?addDaysISO(ends[i-1],1):hire,contract_end_date:end,actual_write_date:null,memo:null}));
  }
  const s1=hire,e1=addDaysISO(s1,6);
  const s2=addDaysISO(e1,1),e2=addDaysISO(addMonthsISO(s2,1),-1);
  const s3=addDaysISO(e2,1),e3=addDaysISO(addMonthsISO(s3,1),-1);
  const s4=addDaysISO(e3,1),e4=addDaysISO(addMonthsISO(s4,1),-1);
  const s5=addDaysISO(e4,1);
  const e5=addDaysISO(addYearsISO(hire,1),-1);
  const rows=[
    [1,'1주 단기계약',s1,e1],
    [2,'1개월 계약',s2,e2],
    [3,'1개월 계약',s3,e3],
    [4,'1개월 계약',s4,e4],
    [5,'1년 채움 계약',s5,e5]
  ];
  return rows.map(([sequence_no,contract_kind,contract_start_date,contract_end_date])=>({sequence_no,contract_kind,contract_start_date,contract_end_date,actual_write_date:null,memo:null}));
}
let chFold=null; // v019: 차수별 펼침 상태 (null=새로 불러옴)
function renderContractHistory(){
  contractHistory.sort((a,b)=>(Number(a.sequence_no)||999)-(Number(b.sequence_no)||999));
  const box=$('contractHistoryList');
  if(!contractHistory.length){box.innerHTML='<div class="history-empty">저장된 근로계약서 이력이 없습니다.</div>';return}
  // v019: 지금 차수만 펼치고 나머지는 한 줄로 접기
  const tk=localDateKey(new Date());let cur=contractHistory.findIndex(r=>r.contract_start_date&&r.contract_start_date<=tk&&(!r.contract_end_date||r.contract_end_date>=tk));
  if(cur<0)cur=contractHistory.findIndex(r=>r.contract_end_date&&r.contract_end_date>=tk);if(cur<0)cur=contractHistory.length-1;
  const fresh=chFold===null;if(fresh)chFold=new Map();
  const isOpen=(r,i)=>{const k=String(r.sequence_no||i+1);if(!chFold.has(k))chFold.set(k,fresh?i===cur:true);return chFold.get(k)};
  box.innerHTML=contractHistory.map((r,i)=>`<div class="contract-history-row${isOpen(r,i)?'':' folded'}" data-contract-index="${i}" data-sequence-no="${esc(r.sequence_no||i+1)}">
    <button type="button" class="ch-sum"></button>
    <div class="contract-seq" title="접기"><strong>${esc(r.sequence_no||i+1)}차</strong><span>${esc(r.contract_kind||'추가 계약')}</span></div>
    <label>계약 시작<input class="ch-start" type="date" value="${esc(r.contract_start_date||'')}"></label>
    <label>계약 종료<input class="ch-end" type="date" value="${esc(r.contract_end_date||'')}"></label>
    <label>실제 작성일<input class="ch-actual" type="date" value="${esc(r.actual_write_date||'')}"></label>
    <label class="contract-complete"><input class="ch-complete" type="checkbox" ${r.actual_write_date?'checked':''}> 작성완료</label>
    <label class="contract-memo">메모<input class="ch-memo" value="${esc(r.memo||'')}"></label>
    <div class="ch-photo"><button type="button" class="ghost ch-cam" data-ch-cam="${i}">📷 계약서 찍기·첨부</button>${r.doc_path?`<button type="button" class="b ok ch-view" data-ch-view="${i}">사진 있음</button>`:''}</div>
    <button type="button" class="contract-row-delete danger-outline">삭제</button>
  </div>`).join('');
  box.querySelectorAll('.contract-history-row').forEach(row=>{
    const complete=row.querySelector('.ch-complete'), actual=row.querySelector('.ch-actual');
    complete.addEventListener('change',()=>{if(complete.checked&&!actual.value)actual.value=row.querySelector('.ch-start').value||localDateKey(new Date());if(!complete.checked)actual.value=''});
    actual.addEventListener('change',()=>{complete.checked=!!actual.value});
    row.querySelector('.contract-row-delete').addEventListener('click',()=>{const i=Number(row.dataset.contractIndex);contractHistory.splice(i,1);renderContractHistory()});
    const sum=row.querySelector('.ch-sum'),k=String(row.dataset.sequenceNo);
    const fillSum=()=>{const st=row.querySelector('.ch-start').value,en=row.querySelector('.ch-end').value,hasPh=!!contractHistory[Number(row.dataset.contractIndex)]?.doc_path;sum.innerHTML=`<b>${esc(row.dataset.sequenceNo)}차</b><span>${st||en?esc(fmtDate(st)||'?')+' ~ '+esc(fmtDate(en)||'?'):'기간 없음'}</span><span class="b ${complete.checked?'ok':'no'}">${complete.checked?'작성완료':'미작성'}</span><span class="ch-sum-cam${hasPh?' ok':''}" data-ch-cam="${esc(row.dataset.contractIndex)}" role="button" aria-label="계약서 사진">${hasPh?'✓':'📷'}</span><i>›</i>`};
    fillSum();
    sum.addEventListener('click',ev=>{if(ev.target.closest('[data-ch-cam]'))return;row.classList.remove('folded');chFold.set(k,true)});
    row.querySelector('.contract-seq').addEventListener('click',()=>{fillSum();row.classList.add('folded');chFold.set(k,false)});
  });
  if(typeof empDocRender==='function')empDocRender();
}
function collectContractHistory(){
  const rows=[...$('contractHistoryList').querySelectorAll('.contract-history-row')];
  return rows.map((row,i)=>({
    sequence_no:Number(row.dataset.sequenceNo)||Number(contractHistory[i]?.sequence_no)||i+1,
    contract_kind:contractHistory[i]?.contract_kind||'추가 계약',
    contract_start_date:row.querySelector('.ch-start').value||null,
    contract_end_date:row.querySelector('.ch-end').value||null,
    actual_write_date:row.querySelector('.ch-actual').value||null,
    memo:row.querySelector('.ch-memo').value.trim()||null,
    ...(contractHistory[i]?.doc_path?{doc_path:contractHistory[i].doc_path}:{}) // v207
  })).sort((a,b)=>a.sequence_no-b.sequence_no);
}
async function loadContractHistory(employeeId){
  chFold=null;
  if(!employeeId){contractHistory=[];renderContractHistory();return}
  const {data,error}=await sb.from(CONTRACT_TABLE).select('*').eq('employee_id',employeeId).order('sequence_no',{ascending:true});
  if(error){console.warn('근로계약서 이력 불러오기 실패',error);contractHistory=[]}else contractHistory=(data||[]).map(x=>({...x}));
  renderContractHistory();
}
async function saveContractHistory(employeeId){
  const rows=collectContractHistory();
  const {error:delErr}=await sb.from(CONTRACT_TABLE).delete().eq('employee_id',employeeId);
  if(delErr)throw delErr;
  if(!rows.length)return;
  const payload=rows.map(r=>({...r,employee_id:employeeId,status:r.actual_write_date?'작성완료':'예정',updated_at:new Date().toISOString()}));
  const {error}=await sb.from(CONTRACT_TABLE).insert(payload);
  if(error)throw error;
}
function contractSummaryDates(rows){
  const valid=(rows||[]).filter(r=>r.contract_start_date||r.contract_end_date);
  if(!valid.length)return {start:null,end:null};
  const starts=valid.map(r=>r.contract_start_date).filter(Boolean).sort();
  const ends=valid.map(r=>r.contract_end_date).filter(Boolean).sort();
  return {start:starts[0]||null,end:ends.at(-1)||null};
}
function closeContractStageModal(){show($('contractStageModal'),false)}
function openContractStageModal(){
  const hire=$('hireDate').value;
  if(!hire){alert('입사일을 먼저 입력해주세요.');return}
  const rows=buildStandardContractSchedule(hire);
  renderContractStageButtons(rows.length);
  $('contractStagePreview').innerHTML=rows.map(r=>`<div><strong>${r.sequence_no}차</strong><span>${esc(r.contract_start_date)} ~ ${esc(r.contract_end_date)}</span></div>`).join('');
  show($('contractStageModal'));
}
function applyContractStage(stage){
  const hire=$('hireDate').value;
  if(!hire){closeContractStageModal();alert('입사일을 먼저 입력해주세요.');return}
  const standard=buildStandardContractSchedule(hire);
  const current=collectContractHistory();
  const keepDetails=(fresh,old)=>old?{...fresh,actual_write_date:old.actual_write_date||null,memo:old.memo||null}:{...fresh};
  if(stage==='all'){
    contractHistory=standard.map(fresh=>keepDetails(fresh,current.find(x=>Number(x.sequence_no)===Number(fresh.sequence_no))));
  }else{
    const seq=Number(stage);
    const fresh=standard.find(x=>x.sequence_no===seq);
    if(!fresh)return;
    const old=current.find(x=>Number(x.sequence_no)===seq);
    const merged=keepDetails(fresh,old);
    contractHistory=current.filter(x=>Number(x.sequence_no)!==seq);
    contractHistory.push(merged);
    contractHistory.sort((a,b)=>Number(a.sequence_no)-Number(b.sequence_no));
  }
  closeContractStageModal();
  renderContractHistory();
}
function autoGenerateContracts(){openContractStageModal()}
function addContractHistoryRow(){
  contractHistory=collectContractHistory();
  const next=Math.max(contractStageCount(),...contractHistory.map(x=>Number(x.sequence_no)||0))+1;
  contractHistory.push({sequence_no:next,contract_kind:'추가 계약',contract_start_date:'',contract_end_date:'',actual_write_date:null,memo:null});
  renderContractHistory();
}

function resetEmployeeModalScroll(){
  const run=()=>{
    const modal=$('modal');
    const card=modal?.querySelector('.modal-card');
    const form=$('employeeForm');
    try{document.activeElement?.blur?.()}catch(e){}
    if(card){card.scrollTop=0;card.scrollLeft=0;if(card.scrollTo)card.scrollTo(0,0)}
    if(form){form.scrollTop=0;form.scrollLeft=0}
    if(modal){modal.scrollTop=0;modal.scrollLeft=0}
  };
  run();
  requestAnimationFrame(run);
  setTimeout(run,40);
  setTimeout(run,120);
}


let imageViewerUrl='';
let imageViewerName='사진.jpg';

function openImageViewerFromPreview(previewId,title,filename){
  const preview=$(previewId);
  const img=preview?.querySelector('img');
  if(!img || !img.src)return;
  imageViewerUrl=img.src;
  imageViewerName=filename||'사진.jpg';
  $('imageViewerTitle').textContent=title||'사진 보기';
  $('imageViewerImg').src=imageViewerUrl;
  $('imageViewer').classList.remove('hidden');
  $('imageViewer').setAttribute('aria-hidden','false');
}

function closeImageViewer(){
  $('imageViewer').classList.add('hidden');
  $('imageViewer').setAttribute('aria-hidden','true');
  $('imageViewerImg').removeAttribute('src');
  imageViewerUrl='';
}

async function saveViewedImage(){
  if(!imageViewerUrl)return;
  try{
    const res=await fetch(imageViewerUrl,{cache:'no-store'});
    if(!res.ok)throw new Error('이미지를 불러올 수 없습니다.');
    const blob=await res.blob();
    const objectUrl=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=objectUrl;
    a.download=imageViewerName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);
  }catch(e){
    // 일부 휴대폰 브라우저에서 외부 이미지 다운로드가 막히면 새 창으로 열어 저장 가능하게 처리
    const a=document.createElement('a');
    a.href=imageViewerUrl;
    a.target='_blank';
    a.rel='noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    alert('사진이 새 화면으로 열렸습니다. 휴대폰에서는 사진을 길게 눌러 저장할 수 있습니다.');
  }
}

function openNew(){currentEmployee=null;contractHistory=[];chFold=null;$('modalTitle').textContent='직원 등록';$('employeeForm').reset();$('photoFile').value='';$('photoCameraFile').value='';$('idDocFile').value='';$('idDocCameraFile').value='';$('site').value=currentCompany!=='전체'?currentCompany:'세원';updateContractRuleHelp();setDocFields(null);document.querySelector('input[name="taxType"][value=""]').checked=true;setNationality('local');updateHandoverVisibility();empSizeLoad(null);empJobLoad(null);$('empId').value='';$('photoPreview').textContent='사진 없음';$('idDocPreview').textContent='등록 없음';show($('photoDeleteBtn'),false);show($('idDocDeleteBtn'),false);show($('idReadBtn'),false);show($('terminateBtn'),false);show($('restoreBtn'),false);show($('deleteBtn'),false);show($('apfOneBtn'),false);renderContractHistory();refreshAnnualLeaveSummary();empModalOpened();show($('modal'));resetEmployeeModalScroll();requestAnimationFrame(()=>{resizeMemoFields();resetEmployeeModalScroll()})}
async function openEdit(id){currentEmployee=employees.find(e=>e.id===id);if(!currentEmployee)return;$('photoFile').value='';$('photoCameraFile').value='';$('idDocFile').value='';$('idDocCameraFile').value='';$('modalTitle').textContent='직원 상세 / 수정';$('empId').value=currentEmployee.id; for(const [db,dom] of Object.entries(fields))$(dom).value=currentEmployee[db]??''; if(!$('site').value)$('site').value='세원'; updateContractRuleHelp(); setDocFields(currentEmployee); updateHandoverVisibility(); empSizeLoad(currentEmployee.id);empJobLoad(currentEmployee.id); const tax=document.querySelector(`input[name="taxType"][value="${CSS.escape(currentEmployee.tax_type||'')}"]`)||document.querySelector('input[name="taxType"][value=""]');if(tax)tax.checked=true;setNationality(currentEmployee.visa?'foreign':'local'); if(currentEmployee.photo_url)$('photoPreview').innerHTML=`<img src="${esc(currentEmployee.photo_url)}">`;else $('photoPreview').textContent='사진 없음';show($('photoDeleteBtn'),!!currentEmployee.photo_url);if(currentEmployee.id_document_url)$('idDocPreview').innerHTML=`<img src="${esc(currentEmployee.id_document_url)}">`;else $('idDocPreview').textContent='등록 없음';show($('idDocDeleteBtn'),!!currentEmployee.id_document_url);idrRefreshBtn();await loadContractHistory(currentEmployee.id);refreshAnnualLeaveSummary();const term=isTerminated(currentEmployee);show($('terminateBtn'),!term);show($('restoreBtn'),term);show($('deleteBtn'),term);show($('apfOneBtn'),true);empModalOpened();show($('modal'));resetEmployeeModalScroll();requestAnimationFrame(()=>{resizeMemoFields();resetEmployeeModalScroll()})}
function closeModal(){empPane('basic');resetEmployeeModalScroll();$('photoFile').value='';$('photoCameraFile').value='';$('idDocFile').value='';$('idDocCameraFile').value='';show($('modal'),false);currentEmployee=null;contractHistory=[]}
function photoPathFromUrl(url){if(!url)return null;try{const u=new URL(url);const marker=`/storage/v1/object/public/${PHOTO_BUCKET}/`;const i=u.pathname.indexOf(marker);return i>=0?decodeURIComponent(u.pathname.slice(i+marker.length)):null}catch{return null}}
async function removeStoredPhoto(url){const path=photoPathFromUrl(url);if(!path)return;const {error}=await sb.storage.from(PHOTO_BUCKET).remove([path]);if(error)throw error}
async function deletePhoto(){
  if(!currentEmployee?.photo_url)return;
  if(!confirm(`${currentEmployee.name} 직원의 사진을 삭제할까요?`))return;
  const oldUrl=currentEmployee.photo_url;
  try{
    const {error}=await sb.from(EMP_TABLE).update({photo_url:null}).eq('id',currentEmployee.id);
    if(error)throw error;
    currentEmployee.photo_url=null;
    try{await removeStoredPhoto(oldUrl)}catch(e){console.warn('Storage 기존 사진 삭제 실패',e)}
    $('photoFile').value='';$('photoCameraFile').value='';
    $('photoPreview').textContent='사진 없음';
    show($('photoDeleteBtn'),false);
    await loadEmployees();
    alert('사진을 삭제했습니다.');
  }catch(e){alert('사진 삭제 실패: '+e.message)}
}
function uploadPhoto(file,id){if(!file)return Promise.resolve(null);return (async()=>{const ext=(file.name.split('.').pop()||'jpg').toLowerCase();const path=`${id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;const {error}=await sb.storage.from(PHOTO_BUCKET).upload(path,file,{upsert:false,cacheControl:'0'});if(error)throw error;const {data}=sb.storage.from(PHOTO_BUCKET).getPublicUrl(path);return data.publicUrl})()}
async function deleteIdDocument(){
  if(!currentEmployee?.id_document_url)return;
  if(!confirm(`${currentEmployee.name} 직원의 신분증/여권 이미지를 삭제할까요?`))return;
  const oldUrl=currentEmployee.id_document_url;
  try{
    const {error}=await sb.from(EMP_TABLE).update({id_document_url:null}).eq('id',currentEmployee.id);
    if(error)throw error;
    currentEmployee.id_document_url=null;
    try{await removeStoredPhoto(oldUrl)}catch(e){console.warn('Storage 기존 신분증/여권 삭제 실패',e)}
    $('idDocFile').value='';$('idDocCameraFile').value='';
    $('idDocPreview').textContent='등록 없음';
    show($('idDocDeleteBtn'),false);
    await loadEmployees();
    alert('신분증/여권 이미지를 삭제했습니다.');
  }catch(e){alert('신분증/여권 삭제 실패: '+e.message)}
}
function uploadIdDocument(file,id){
  if(!file)return Promise.resolve(null);
  return (async()=>{
    const ext=(file.name.split('.').pop()||'jpg').toLowerCase();
    const path=`id-documents/${id}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    const {error}=await sb.storage.from(PHOTO_BUCKET).upload(path,file,{upsert:false,cacheControl:'0'});
    if(error)throw error;
    const {data}=sb.storage.from(PHOTO_BUCKET).getPublicUrl(path);
    return data.publicUrl
  })()
}
async function saveEmployee(ev){
  ev.preventDefault();
  try{
    const isUpdate=!!$('empId').value;
    const id=$('empId').value||crypto.randomUUID();
    const obj={};
    for(const [db,dom] of Object.entries(fields)){
      const el=$(dom);
      obj[db]=el.type==='number'?(el.value?Number(el.value):null):(el.value.trim()||null);
    }
    if(obj.hire_date&&obj.hire_date>='2025-08-01')obj.handover_date=null;
    const leaveBase=annualLeaveBaseForEmployee({id,hire_date:obj.hire_date});
    if(Number(leaveBase.serviceYears||0)<1){
      obj.annual_leave_unused_days=0;
      obj.annual_leave_carryover_days=0;
    }else{
      const carry=Number(obj.annual_leave_carryover_days||0);
      if(!Number.isFinite(carry)||carry<0||carry>80){alert('이월 연차일수를 확인해주세요.');$('annualLeaveCarryoverInput').focus();return}
      obj.annual_leave_unused_days=0;
      obj.annual_leave_carryover_days=Math.round(carry*10)/10;
    }
    const leaveInputRaw=$('annualLeaveGrantedInput').value;
    const leaveInput=leaveInputRaw===''?leaveBase.autoGranted:Number(leaveInputRaw);
    if(!Number.isFinite(leaveInput)||leaveInput<0){alert('발생 연차일수를 확인해주세요.');$('annualLeaveGrantedInput').focus();return}
    if(leaveBase.periodStart&&Math.abs(leaveInput-leaveBase.autoGranted)>0.001&&leaveInput!==leaveAutoShown){
      obj.annual_leave_granted_override=Math.round(leaveInput*10)/10;
      obj.annual_leave_override_period_start=leaveBase.periodStart;
    }else{
      obj.annual_leave_granted_override=null;
      obj.annual_leave_override_period_start=null;
    }
    const foreign=$('nationalityForeign').checked;
    if(!foreign)obj.visa=null;
    obj.tax_type=document.querySelector('input[name="taxType"]:checked')?.value||null;
    if(docV8Ready()){obj.uses_dorm=$('usesDorm').checked;obj.doc_dorm_submitted=$('usesDorm').checked&&$('docDorm').checked}
    if(referralReady()&&$('referralPaid')){const paid=$('referralPaid').checked;obj.referral_fee_paid=paid;obj.referral_fee_paid_on=paid?($('referralPaidOn').value||localDateKey(today())):null}
    const historyRows=collectContractHistory();
    const summary=contractSummaryDates(historyRows);
    obj.contract_start_date=summary.start;
    obj.contract_end_date=summary.end;
    obj.employment_status=(obj.termination_date&&daysUntil(obj.termination_date)<=0)?'퇴사':'재직';

    const photoFile=$('photoCameraFile').files[0]||$('photoFile').files[0]||null;
    const idDocFile=$('idDocCameraFile').files[0]||$('idDocFile').files[0]||null;
    const oldPhoto=currentEmployee?.photo_url||null;
    const oldIdDoc=currentEmployee?.id_document_url||null;
    let newPhoto=null;
    let newIdDoc=null;

    // 핵심: 새 사진을 직접 선택/촬영한 경우에만 사진 URL을 변경한다.
    if(photoFile){newPhoto=await uploadPhoto(photoFile,id);obj.photo_url=newPhoto}
    else if(!isUpdate){obj.photo_url=null}

    if(idDocFile){newIdDoc=await uploadIdDocument(idDocFile,id);obj.id_document_url=newIdDoc}
    else if(!isUpdate){obj.id_document_url=null}

    if(isUpdate){
      const {error}=await sb.from(EMP_TABLE).update(obj).eq('id',id);
      if(error)throw error;
    }else{
      obj.id=id;
      const {data:{user}}=await sb.auth.getUser();
      obj.created_by=user?.id||null;
      const {error}=await sb.from(EMP_TABLE).insert(obj);
      if(error)throw error;
    }

    // DB가 새 URL로 정상 저장된 뒤에만 기존 파일을 삭제
    if(newPhoto&&oldPhoto&&oldPhoto!==newPhoto){try{await removeStoredPhoto(oldPhoto)}catch(e){console.warn('기존 사진 삭제 실패',e)}}
    if(newIdDoc&&oldIdDoc&&oldIdDoc!==newIdDoc){try{await removeStoredPhoto(oldIdDoc)}catch(e){console.warn('기존 신분증/여권 삭제 실패',e)}}

    await empSizeSave(id,obj.site); // v202: 대한전선 옷 사이즈
    await empJobSave(id,obj.site); // v267: 대한전선 인원현황 칸
    contractHistory=historyRows;
    await saveContractHistory(id);
    closeModal();
    await loadEmployees();
  }catch(e){alert('저장 실패: '+e.message)}
}
async function terminate(){if(!currentEmployee)return;const d=prompt('퇴사일을 입력하세요 (YYYY-MM-DD)',new Date().toISOString().slice(0,10));if(!d)return;if(!confirm(`${currentEmployee.name} 직원을 퇴사 처리할까요?`))return; const status=daysUntil(d)>0?'재직':'퇴사'; const {error}=await sb.from(EMP_TABLE).update({employment_status:status,termination_date:d}).eq('id',currentEmployee.id);if(error)return alert(error.message);closeModal();await loadEmployees()}
async function restore(){if(!currentEmployee||!confirm(`${currentEmployee.name} 직원을 재직자로 복구할까요?`))return;const {error}=await sb.from(EMP_TABLE).update({employment_status:'재직',termination_date:null}).eq('id',currentEmployee.id);if(error)return alert(error.message);closeModal();await loadEmployees()}
async function permanentDelete(){if(!currentEmployee)return;if(!confirm(`${currentEmployee.name} 직원 정보를 영구삭제합니다. 되돌릴 수 없습니다.`))return;if(!confirm('정말 영구삭제할까요?'))return;(async()=>{try{if(currentEmployee.photo_url){try{await removeStoredPhoto(currentEmployee.photo_url)}catch(e){console.warn('사진 삭제 실패',e)}}if(currentEmployee.id_document_url){try{await removeStoredPhoto(currentEmployee.id_document_url)}catch(e){console.warn('신분증/여권 삭제 실패',e)}}const {error}=await sb.from(EMP_TABLE).delete().eq('id',currentEmployee.id);if(error)throw error;closeModal();await loadEmployees()}catch(e){alert('영구삭제 실패: '+e.message)}})()}
async function imageToExcelData(url){
  if(!url)return null;
  try{
    const res=await fetch(url,{cache:'no-store'});
    if(!res.ok)throw new Error('사진 불러오기 실패');
    const blob=await res.blob();
    let useBlob=blob;
    let extension='jpeg';
    const type=(blob.type||'').toLowerCase();
    if(type.includes('png')) extension='png';
    else if(type.includes('jpeg')||type.includes('jpg')) extension='jpeg';
    else{
      // ExcelJS가 지원하지 않는 WEBP 등은 PNG로 변환
      const bmp=await createImageBitmap(blob);
      const canvas=document.createElement('canvas');
      canvas.width=bmp.width;canvas.height=bmp.height;
      canvas.getContext('2d').drawImage(bmp,0,0);
      useBlob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png',0.92));
      extension='png';
      if(bmp.close)bmp.close();
    }
    const base64=await new Promise((resolve,reject)=>{
      const fr=new FileReader();
      fr.onload=()=>resolve(fr.result);
      fr.onerror=()=>reject(fr.error||new Error('사진 변환 실패'));
      fr.readAsDataURL(useBlob);
    });
    return {base64,extension};
  }catch(e){
    console.warn('엑셀 사진 삽입 실패',url,e);
    return null;
  }
}

function safeExcelSheetName(name){
  return String(name||'평택 인력관리').replace(/[\/?*\[\]:]/g,'_').slice(0,31)||'평택 인력관리';
}

/* v246: 직원 목록 엑셀 만들기 (「엑셀 내보내기」와 PC 백업이 같이 씀) */
async function buildEmployeeExcel(list,sheetName,onStep,intoWb){/* v250: intoWb 주면 그 통합문서에 시트만 넣음 (매일 백업 엑셀) */
    const workbook=intoWb||new ExcelJS.Workbook();
    if(!intoWb){workbook.creator='가나안ERP';workbook.created=new Date()}
    const ws=workbook.addWorksheet(safeExcelSheetName(sheetName));
    ws.views=[{state:'frozen',ySplit:1}];

    const headers=[
      ['직원사진',null,16],['신분증/여권',null,18],
      ['소속','site',12],['성명','name',14],['성별','gender',8],['내/외국인','nationality_display',11],['부서','department',18],['시급','hourly_wage',12],['비자','visa',12],
      ['주민번호','resident_no',18],['전화번호','phone',16],['주소','address',36],
      ['면접경로','interview_route',18],['락커룸','locker_room',16],['4대보험/3.3%','tax_type',14],
      ['근무이력','work_history',34],['입사일','hire_date',13],['인계일','handover_date',13],
      ['연차 정산일','annual_leave_settlement_date',14],['연차 자동발생','annual_leave_auto_granted',12],['연차 발생(적용)','annual_leave_granted',13],['이월연차','annual_leave_carryover_days',11],['연차 총보유','annual_leave_total_available',11],['연차 사용','annual_leave_used',11],['연차 잔여','annual_leave_remaining',11],['연차수당','annual_leave_allowance',15],
      ['퇴직금정산일','severance_settlement_date',16],['퇴사일','termination_date',13],
      ['은행','bank',12],['계좌번호','account_no',20],['예금주','account_holder',12],
      ['현재 계약','contract_now',16],['근로계약서','doc_contract_display',11],['신분증','doc_id_display',9],['통장사본','doc_bank_display',9],['기숙사','dorm_display',8],['기숙사 계약서','doc_dorm_display',12],['소개비','referral_display',10],
      ['특이사항','notes',32],['재직상태','employment_status',12]
    ];

    ws.columns=headers.map(h=>({header:h[0],key:h[1]||undefined,width:h[2]}));
    ws.getRow(1).height=25;
    ws.getRow(1).eachCell(cell=>{
      cell.font={bold:true,name:'맑은 고딕'};
      cell.alignment={vertical:'middle',horizontal:'center',wrapText:true};
      cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE2E8F0'}};
      cell.border={top:{style:'thin',color:{argb:'FFCBD5E1'}},bottom:{style:'thin',color:{argb:'FFCBD5E1'}},left:{style:'thin',color:{argb:'FFCBD5E1'}},right:{style:'thin',color:{argb:'FFCBD5E1'}}};
    });

    for(let i=0;i<list.length;i++){
      const e=list[i];
      const leaveInfo=annualLeaveInfoForEmployee(e);
      const values=headers.map((h,idx)=>{
        if(idx<2)return '';
        if(h[1]==='nationality_display')return nationalityLabel(e);
        if(h[1]==='contract_now'){const c=currentContractInfo(e);return c.noEnd?`${c.seq}차 종료일 미입력`:c.end?`${c.seq?c.seq+'차 ':''}~${c.end}`:''}
        if(h[1]==='doc_contract_display')return contractDocStatus(e).label;
        if(h[1]==='doc_id_display')return idDocOk(e)?'O':'X';
        if(h[1]==='doc_bank_display')return bankKind(e)||'X';
        if(h[1]==='dorm_display')return e.uses_dorm?'사용':'';
        if(h[1]==='doc_dorm_display')return e.uses_dorm?(e.doc_dorm_submitted?'O':'X'):'';
        if(h[1]==='referral_display')return isReferral(e)?(referralWho(e)+' 소개 · ')+(e.referral_fee_paid?('지급'+(e.referral_fee_paid_on?' '+e.referral_fee_paid_on:'')):referralPending(e)?referralDue(e)+' 지급 예정':'미지급'):'';
        if(h[1]==='annual_leave_auto_granted')return leaveInfo.autoGranted;
        if(h[1]==='annual_leave_granted')return leaveInfo.granted;
        if(h[1]==='annual_leave_carryover_days')return leaveInfo.carryover;
        if(h[1]==='annual_leave_total_available')return leaveInfo.totalAvailable;
        if(h[1]==='annual_leave_used')return leaveInfo.used;
        if(h[1]==='annual_leave_remaining')return leaveInfo.remaining;
        if(h[1]==='annual_leave_allowance')return leaveInfo.allowance.missingYears.length?'최저시급 미등록':leaveInfo.allowance.amount;
        return e[h[1]]??'';
      });
      const row=ws.addRow(values);
      row.height=86;
      row.eachCell({includeEmpty:true},cell=>{
        cell.font={name:'맑은 고딕',size:10};
        cell.alignment={vertical:'middle',wrapText:true};
        cell.border={top:{style:'thin',color:{argb:'FFE5E7EB'}},bottom:{style:'thin',color:{argb:'FFE5E7EB'}},left:{style:'thin',color:{argb:'FFE5E7EB'}},right:{style:'thin',color:{argb:'FFE5E7EB'}}};
      });

      const [photo,idDoc]=await Promise.all([
        imageToExcelData(e.photo_url),
        imageToExcelData(e.id_document_url)
      ]);
      const excelRow=row.number-1;
      if(photo){
        const imageId=workbook.addImage(photo);
        ws.addImage(imageId,{tl:{col:0.12,row:excelRow+0.08},ext:{width:78,height:78}});
      }else if(e.photo_url){
        row.getCell(1).value={text:'사진 열기',hyperlink:e.photo_url};
        row.getCell(1).font={name:'맑은 고딕',size:9,underline:true};
      }
      if(idDoc){
        const imageId=workbook.addImage(idDoc);
        ws.addImage(imageId,{tl:{col:1.12,row:excelRow+0.08},ext:{width:94,height:78}});
      }else if(e.id_document_url){
        row.getCell(2).value={text:'사진 열기',hyperlink:e.id_document_url};
        row.getCell(2).font={name:'맑은 고딕',size:9,underline:true};
      }
      onStep&&onStep(i+1,list.length);
      if(i%8===7)await new Promise(r=>setTimeout(r,0));
    }

    ws.autoFilter={from:{row:1,column:1},to:{row:1,column:headers.length}};

    const employeeIds=list.map(x=>x.id);
    if(employeeIds.length){
      const {data:hist,error:histErr}=await sb.from(CONTRACT_TABLE).select('*').in('employee_id',employeeIds).order('employee_id').order('sequence_no');
      if(!histErr&&hist?.length){
        const nameMap=new Map(list.map(x=>[x.id,x]));
        const hs=workbook.addWorksheet('근로계약서이력');
        hs.columns=[
          {header:'성명',key:'name',width:14},{header:'소속',key:'site',width:10},{header:'차수',key:'seq',width:8},{header:'구분',key:'kind',width:16},
          {header:'계약 시작일',key:'start',width:14},{header:'계약 종료일',key:'end',width:14},{header:'실제 작성일',key:'actual',width:14},
          {header:'상태',key:'status',width:12},{header:'메모',key:'memo',width:30}
        ];
        hs.getRow(1).font={bold:true,name:'맑은 고딕'};
        hist.forEach(h=>{const e=nameMap.get(h.employee_id)||{};hs.addRow({name:e.name||'',site:e.site||'',seq:h.sequence_no,kind:h.contract_kind||'',start:h.contract_start_date||'',end:h.contract_end_date||'',actual:h.actual_write_date||'',status:h.status||'',memo:h.memo||''})});
        hs.eachRow((row,n)=>{row.alignment={vertical:'middle',wrapText:true};row.font={name:'맑은 고딕',size:n===1?10:9}});
        hs.autoFilter={from:{row:1,column:1},to:{row:1,column:9}};
      }
    }

    return intoWb?workbook:workbook.xlsx.writeBuffer();
}
async function exportExcel(){
  if(currentTab==='연차현황')return exportLeaveExcel(); // v153: 연차현황에서는 연차 표로 내보내기
  const btn=$('exportBtn');
  const oldText=btn.textContent;
  try{
    if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 시도해주세요.');
    const list=filtered();
    if(!list.length){alert('내보낼 직원이 없습니다.');return}
    btn.disabled=true;btn.textContent='엑셀 만드는 중...';

    const buffer=await buildEmployeeExcel(list,`${companyLabel()} ${tabLabel()}`,(i,n)=>btn.textContent=`엑셀 만드는 중... ${i}/${n}`);
    const blob=new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=`가나안ERP_${companyLabel()}_${tabLabel()}_${new Date().toISOString().slice(0,10)}.xlsx`;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
  }catch(e){
    alert('엑셀 내보내기 실패: '+e.message);
  }finally{
    btn.disabled=false;btn.textContent=oldText;
  }
}
// v153: 연차현황 엑셀 내보내기 (지금 보고 있는 회사·검색·정렬 그대로) - 시트1 직원별 합계, 시트2 사용 내역(연도 선택 반영)
async function exportLeaveExcel(){
  const btns=[$('exportBtn'),$('leaveExportBtn')].filter(Boolean);const olds=btns.map(b=>b.textContent);
  try{
    if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 시도해주세요.');
    const q=($('leaveHistorySearch')?.value||'').trim().toLowerCase();
    const year=$('leaveHistoryYear')?.value||'전체';
    const rows=employees.filter(e=>!isTerminated(e)).filter(inCompany).filter(e=>!q||[e.name,e.department,e.phone,e.visa].some(v=>String(v||'').toLowerCase().includes(q)));
    const list=sortLeaveList(rows.map(e=>({e,i:annualLeaveInfoForEmployee(e)})));
    if(!list.length){alert('내보낼 직원이 없습니다.');return}
    btns.forEach(b=>{b.disabled=true;b.textContent='엑셀 만드는 중...'});
    const wb=new ExcelJS.Workbook();wb.creator='가나안ERP';wb.created=new Date();
    const border={top:{style:'thin',color:{argb:'FFCBD5E1'}},bottom:{style:'thin',color:{argb:'FFCBD5E1'}},left:{style:'thin',color:{argb:'FFCBD5E1'}},right:{style:'thin',color:{argb:'FFCBD5E1'}}};
    const sheet=(name,cols)=>{const ws=wb.addWorksheet(name);ws.views=[{state:'frozen',ySplit:1}];ws.columns=cols.map(([h,w])=>({header:h,width:w}));
      ws.getRow(1).height=22;ws.getRow(1).eachCell(c=>{c.font={bold:true,name:'맑은 고딕'};c.alignment={vertical:'middle',horizontal:'center'};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFE2E8F0'}};c.border=border});return ws};
    const finish=ws=>{ws.eachRow((r,n)=>{if(n>1)r.eachCell({includeEmpty:true},c=>{c.border=border;c.font={name:'맑은 고딕'}})});ws.autoFilter={from:{row:1,column:1},to:{row:1,column:ws.columns.length}}};
    const num=v=>Math.round(Number(v||0)*10)/10;
    const ws1=sheet('연차현황',[['No.',6],['소속',11],['성명',12],['부서',16],['입사일',12],['연차기간 시작',13],['연차기간 끝',13],['기준',13],['발생',8],['이월',8],['총보유',9],['사용',8],['잔여',8]]);
    list.forEach(({e,i},n)=>{const r=ws1.addRow([n+1,siteOf(e),e.name||'',deptLabel(e)||'',e.hire_date||'',i.periodStart||'',i.periodEnd||'',i.periodBasis==='재계약시작일'?'재계약시작일':'입사일',num(i.granted),num(i.carryover),num(i.totalAvailable),num(i.used),num(i.remaining)]);
      if(i.remaining<0)r.getCell(13).font={name:'맑은 고딕',color:{argb:'FFB91C1C'},bold:true}});
    finish(ws1);
    const ws2=sheet(year==='전체'?'사용내역':`사용내역 ${year}년`,[['성명',12],['소속',11],['부서',16],['시작일',12],['종료일',12],['요일',6],['종류',10],['차감일수',9],['기간',10],['출처',13],['메모',30]]);
    list.forEach(({e,i})=>{
      annualLeaveUsageEvents(e.id).filter(ev=>year==='전체'||String(ev.start_date||'').slice(0,4)===year).slice().reverse().forEach(ev=>{
        const d=parseDate(ev.start_date);const cur=i.periodStart&&ev.start_date>=i.periodStart&&ev.start_date<=i.periodEnd;
        ws2.addRow([e.name||'',siteOf(e),deptLabel(e)||'',ev.start_date||'',ev.end_date&&ev.end_date!==ev.start_date?ev.end_date:'',(!ev.end_date||ev.end_date===ev.start_date)&&d?LEAVE_WD[d.getDay()]:'',leaveUsageKind(ev),num(Number(ev.leave_days||1)||0),cur?'현재 기간':'이전 기간',leaveUsageSource(ev),String(ev.memo||'')]);
      })});
    finish(ws2);
    const buffer=await wb.xlsx.writeBuffer();
    const blob=new Blob([buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;
    a.download=`가나안ERP_${companyLabel()}_연차현황_${localDateKey(today())}.xlsx`;
    document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
  }catch(err){alert('엑셀 내보내기 실패: '+err.message)}
  finally{btns.forEach((b,k)=>{b.disabled=false;b.textContent=olds[k]})}
}
async function init(){if(!sb){$('loginError').textContent='config.js의 Supabase 설정을 확인하세요.';return}const {data:{session}}=await sb.auth.getSession();if(session)enter(session.user); sb.auth.onAuthStateChange((_e,s)=>{if(s)enter(s.user);else{show($('loginView'));show($('appView'),false)}})}
async function enter(user){show($('loginView'),false);show($('appView'));$('userEmail').textContent='';await loadMyAccount(user);await loadAccess(user);try{await loadEmployees()}catch(e){alert('데이터를 불러오지 못했습니다: '+e.message)}await Promise.all([loadCalendarEvents(true),loadBirthdayChecks(true)]);subscribeCalendar();if(currentTab==='달력')renderCalendar();else render()}
// ----- v007: 이름 + 숫자 4자리 로그인 (Cloudflare Worker /api 를 거쳐 로그인) -----
async function api(path,body,method){const h={'content-type':'application/json'};const {data:{session}}=await sb.auth.getSession();if(session)h.authorization='Bearer '+session.access_token;const r=await fetch(path,{method:method||(body?'POST':'GET'),headers:h,body:body?JSON.stringify(body):undefined,cache:'no-store'});let d=null;try{d=await r.json()}catch{}if(!r.ok)throw new Error(d?.message||('서버 응답 오류 ('+r.status+')'));return d}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();$('loginError').textContent='';const btn=e.target.querySelector('button[type=submit]');btn.disabled=true;try{const d=await api('/api/login',{name:$('loginName').value,pin:$('loginPin').value});const {error}=await sb.auth.setSession({access_token:d.access_token,refresh_token:d.refresh_token});if(error)throw error;$('loginPin').value=''}catch(err){$('loginError').textContent=err.message;$('loginPin').value='';$('loginPin').focus()}finally{btn.disabled=false}});
(async()=>{try{const st=await api('/api/status');if(st.needs_setup)show($('setupBtn'))}catch(e){}})();
$('setupBtn').onclick=async()=>{const code=prompt('설치 암호(Cloudflare에 넣은 SETUP_CODE)를 입력하세요.');if(!code)return;const name=prompt('첫 관리자 이름');if(!name)return;const pin=prompt('비밀번호 숫자 4자리');if(!/^\d{4}$/.test(pin||''))return alert('숫자 4자리로 입력해주세요.');try{await api('/api/setup',{setup_code:code,name,pin});alert('관리자 계정을 만들었습니다. 이제 로그인하세요.');show($('setupBtn'),false);$('loginName').value=name.trim();$('loginPin').focus()}catch(err){alert(err.message)}};
let myAccount=null;
// v027: 화면 이름만 바꿈 (DB 값은 그대로) 관리자=admin(맨 위, 계정 관리 가능), 사용자=manager(계정 관리 안 보임)
const TOP_NAME='가나안'; // v028: 이 이름의 admin 계정은 '총괄'로 표시
function roleLabel(r,name){return r==='관리자'&&String(name||'').trim()===TOP_NAME?'총괄':r==='관리자'?'admin':r==='사용자'?'manager':String(r||'')}
async function loadMyAccount(user){myAccount=null;try{const {data}=await sb.from('erp_accounts').select('name,role').eq('id',user.id).maybeSingle();myAccount=data||null}catch(e){}
  $('userEmail').textContent=myAccount?`${myAccount.name}${' ('+roleLabel(myAccount.role,myAccount.name)+')'}`:(user.email||'');
  document.querySelectorAll('.admin-only').forEach(el=>show(el,myAccount?.role==='관리자'));
  if((currentTab==='계정'||currentTab==='연동')&&myAccount?.role!=='관리자')currentTab='대시보드';
  if(myAccount?.role==='관리자')refreshLinkCount();}
let accountsCache=[];
function fmtDT(v){if(!v)return '-';const d=new Date(v);return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}
function accountMsg(t,isErr){const el=$('accountMsg');el.textContent=t;el.style.color=isErr?'#b91c1c':'';show(el,!!t)}
async function renderAccountsView(){
  if(currentTab!=='계정')return;
  showErpView('accountsView');show($('addBtn'),false);
  if(myAccount?.role!=='관리자'){$('accountsTable').innerHTML='<tr><td colspan="5">admin만 볼 수 있습니다.</td></tr>';return}
  try{accountsCache=await api('/api/accounts')}catch(e){$('accountsTable').innerHTML=`<tr><td colspan="5">${esc(e.message)}</td></tr>`;return}
  const now=Date.now();
  $('accountsTable').innerHTML=accountsCache.map(a=>{const locked=a.locked_until&&Date.parse(a.locked_until)>now;
    const st=!a.active?'<span class="b no">사용 중지</span>':locked?'<span class="b lock">잠김</span>':'<span class="b ok">사용</span>';
    return `<tr><td><b>${esc(a.name)}</b>${a.me?' <small>(나)</small>':''}</td><td><span class="b ${a.role==='관리자'?'bl':'gy'}">${roleLabel(a.role,a.name)}</span></td><td>${esc(a.site?a.site+'만':'전체')}</td><td>${st}</td><td>${esc(fmtDT(a.last_login_at))}</td>
    <td><div class="acc-actions"><button type="button" class="ghost" data-acc-pin="${esc(a.id)}">비밀번호 초기화</button><button type="button" class="ghost" data-acc-site="${esc(a.id)}">회사</button><button type="button" class="ghost" data-acc-role="${esc(a.id)}">권한</button>${a.me?'':`<button type="button" class="${a.active?'danger-outline':'success'}" data-acc-active="${esc(a.id)}">${a.active?'사용 중지':'다시 사용'}</button>`}</div></td></tr>`}).join('')||'<tr><td colspan="5">계정이 없습니다.</td></tr>';
  renderPhotoMove();
  bkdShow(); // v244 PC 백업 폴더
  bkRender(); // v209 매일 백업
}
$('accountForm').onsubmit=async e=>{e.preventDefault();const pin=$('accPin').value;if(!/^\d{4}$/.test(pin))return accountMsg('비밀번호는 숫자 4자리입니다.',true);
  try{const a=await api('/api/accounts',{name:$('accName').value,pin,role:$('accRole').value,site:$('accSite').value||null});accountMsg(`'${a.name}' 계정을 만들었습니다. 이름과 숫자 4자리를 본인에게 알려주세요.`);e.target.reset();renderAccountsView()}catch(err){accountMsg(err.message,true)}};
$('accountsTable').onclick=async e=>{const b=e.target.closest('button');if(!b)return;const id=b.dataset.accPin||b.dataset.accSite||b.dataset.accRole||b.dataset.accActive;const a=accountsCache.find(x=>x.id===id);if(!a)return;
  try{
    if(b.dataset.accPin){const pin=prompt(`${a.name} 의 새 비밀번호 (숫자 4자리)`);if(pin===null)return;if(!/^\d{4}$/.test(pin))return alert('숫자 4자리로 입력해주세요.');await api('/api/accounts/pin',{id,pin});accountMsg(`${a.name} 비밀번호를 바꿨습니다. 잠김도 풀렸습니다.`)}
    else if(b.dataset.accSite){const v=prompt(`${a.name} 이(가) 볼 수 있는 회사\n전체 / ${COMPANIES.join(' / ')} 중 하나를 입력하세요.`,a.site||'전체');if(v===null)return;const site=v.trim()==='전체'||!v.trim()?null:v.trim();if(site&&!COMPANIES.includes(site))return alert(`전체, ${COMPANIES.join(', ')} 중 하나로 입력해주세요.`);await api('/api/accounts/site',{id,site});accountMsg(`${a.name}: ${site?site+'만':'전체'} 보기로 바꿨습니다. 다음 로그인부터 적용됩니다.`)}
    else if(b.dataset.accRole){const role=a.role==='관리자'?'사용자':'관리자';if(!confirm(`${a.name} 을(를) '${roleLabel(role)}'(으)로 바꿀까요?`))return;await api('/api/accounts/role',{id,role});accountMsg(`${a.name}: ${roleLabel(role)}`)}
    else if(b.dataset.accActive){const active=!a.active;if(!confirm(`${a.name} 계정을 ${active?'다시 사용':'사용 중지'}할까요?`))return;await api('/api/accounts/active',{id,active});accountMsg(`${a.name}: ${active?'다시 사용':'사용 중지'}`)}
    renderAccountsView();
  }catch(err){accountMsg(err.message,true)}};
// 기존 DB(osmeoigypxzlfftcufcu)에 남아 있는 직원 사진·신분증을 새 DB로 옮기기 (관리자 화면)
const OLD_PHOTO_HOST='osmeoigypxzlfftcufcu.supabase.co';
const SAMWOO_PHOTO_HOST='fnxffgnshuiwshyjgtll.supabase.co'; // v052: 삼우 사이트 DB
const OLD_PHOTO_HOSTS=[OLD_PHOTO_HOST,SAMWOO_PHOTO_HOST];
function oldPhotoTargets(){const out=[];employees.forEach(e=>['photo_url','id_document_url'].forEach(f=>{if(e[f]&&OLD_PHOTO_HOSTS.some(h=>String(e[f]).includes(h)))out.push({e,f})}));return out}
// v052: 삼우 사진은 버킷 이름이 달라서(employee-photos) samwoo/ 폴더 아래로 옮김
function movePhotoPath(url){if(!String(url).includes(SAMWOO_PHOTO_HOST))return photoPathFromUrl(url);try{const m=new URL(url).pathname.match(/\/storage\/v1\/object\/public\/[^/]+\/(.+)$/);return m?'samwoo/'+decodeURIComponent(m[1]):null}catch{return null}}
function renderPhotoMove(){const t=oldPhotoTargets();show($('photoMoveBox'),t.length>0);if(t.length)$('photoMoveInfo').textContent=`아직 기존 DB·삼우 DB에 있는 사진·신분증 ${t.length}개. 누르면 새 DB로 복사하고 주소를 바꿉니다. 기존 파일은 지우지 않습니다.`}
$('photoMoveBtn').onclick=async()=>{const btn=$('photoMoveBtn'),log=$('photoMoveLog');btn.disabled=true;log.textContent='';let ok=0,bad=0;
  for(const {e,f} of oldPhotoTargets()){const label=`${e.name} ${f==='photo_url'?'사진':'신분증'}`;
    try{const path=movePhotoPath(e[f]);if(!path)throw new Error('주소 형식을 알 수 없음');const r=await fetch(e[f],{cache:'no-store'});if(!r.ok)throw new Error('내려받기 실패 '+r.status);const blob=await r.blob();
      const {error}=await sb.storage.from(PHOTO_BUCKET).upload(path,blob,{upsert:true,contentType:blob.type||undefined,cacheControl:'0'});if(error)throw error;
      const nu=sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;const {error:ue}=await sb.from(EMP_TABLE).update({[f]:nu}).eq('id',e.id);if(ue)throw ue;e[f]=nu;ok++;log.textContent+=`✓ ${label}\n`}
    catch(err){bad++;log.textContent+=`✗ ${label}: ${err.message||err}\n`}}
  log.textContent+=`\n끝: 성공 ${ok}개 / 실패 ${bad}개`;btn.disabled=false;renderPhotoMove()};

// ===== v008: 피복 관리 · 서류(신분증·통장사본·기숙사 계약서) · 부서 묶음(산업전선/포장) =====
// v067: 장화 칸 뺌(안전장화는 그대로). DB의 장화 기록은 지우지 않고 화면·엑셀에서만 안 보임
const UNI_ITEMS=['여름상의','여름하의','춘추하의','겨울하의','조끼','바람막이','후리스','패딩','안전화','안전장화','안전방화','안전모','우비'];
const UNI_SIZE_FROM={'여름상의':'top_size','조끼':'top_size','바람막이':'top_size','패딩':'top_size','여름하의':'bottom_size','춘추하의':'bottom_size','겨울하의':'bottom_size','안전화':'shoe_size','안전장화':'shoe_size','장화':'shoe_size','안전방화':'shoe_size'};
let uniItems=new Map(),uniSizes=new Map(),uniReady=null,uniGroup='전체',deptRows=[],deptReady=false;
const uKey=(id,item)=>id+'|'+item;
// 부서 묶음: 부서 표(erp_departments)의 상위 값, 없으면 대한전선은 포장·마킹 → 포장, 나머지 → 산업전선
function deptParent(site,dept){const d=String(dept||'').trim();const r=deptRows.find(x=>x.site===site&&x.name===d);if(r)return r.parent||'';if(site!=='대한전선')return '';return /^(포장|마킹)/.test(d)?'포장':'산업전선'}
function groupOf(e){const s=siteOf(e);const p=deptParent(s,e.department);return p?`${s} ${p}`:s}
async function loadDepartments(){try{const {data,error}=await sb.from('erp_departments').select('site,name,parent,sort_no');if(error)throw error;deptRows=data||[];deptReady=true}catch(e){deptRows=[];deptReady=false}fillDeptDatalist()}
function fillDeptDatalist(){const dl=$('deptOptions');if(!dl)return;const site=$('site')?.value||'';const names=new Set(deptRows.filter(r=>!site||r.site===site).map(r=>r.name));employees.forEach(e=>{if((!site||siteOf(e)===site)&&String(e.department||'').trim())names.add(String(e.department).trim())});dl.innerHTML=[...names].sort((a,b)=>a.localeCompare(b,'ko')).map(n=>`<option value="${esc(n)}">`).join('')}
// ----- 서류 -----
function docV8Ready(){return !employees.length||Object.prototype.hasOwnProperty.call(employees[0],'doc_bank_submitted')}
function idDocOk(e){return docHasPhoto(e,'id')} // v015: 사진 있으면 있음
function bankDocOk(e){return docHasPhoto(e,'bank')||hasAccountNo(e)} // v030: 통장사본 없어도 계좌번호 있으면 됨
function hasAccountNo(e){return !!String(e.account_no||'').replace(/[^0-9]/g,'')}
function bankKind(e){return docHasPhoto(e,'bank')?'통장':hasAccountNo(e)?'계좌':''}
// ----- v010: 신분증·통장사본 사진 (비공개 보관함, 직원 폴더별) -----
const PRIVATE_BUCKET='erp-private-docs';
const CAM_SVG='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';
function openDocMenu(btn){const m=$('docMenu');const id=btn.dataset.id,kind=btn.dataset.docmenu;const e=employees.find(x=>x.id===id);if(!e)return;
  m.dataset.id=id;m.dataset.kind=kind;$('docMenuTitle').textContent=`${e.name} · ${DOC_KIND[kind].label}`;show($('docMenuView'),docHasPhoto(e,kind));placeDocMenu(btn)}
// v280: 근로계약서도 같은 창에서 바로 촬영/사진 고르기 (안드로이드는 capture 없는 사진 고르기에 카메라가 안 나옴)
function openContractPhotoMenu(btn,i){const m=$('docMenu'),r=contractHistory[i];if(!r)return;
  m.dataset.id=String(i);m.dataset.kind='contract';$('docMenuTitle').textContent=`${r.sequence_no||i+1}차 근로계약서 사진`;show($('docMenuView'),!!r.doc_path);placeDocMenu(btn)}
function placeDocMenu(btn){const m=$('docMenu');show(m,true);const r=btn.getBoundingClientRect();const mw=m.offsetWidth,mh=m.offsetHeight;
  if(window.innerWidth<=600){m.classList.add('sheet');m.style.left=m.style.top=''}else{m.classList.remove('sheet');m.style.left=Math.min(window.innerWidth-mw-8,Math.max(8,r.left))+'px';m.style.top=(r.bottom+mh+8>window.innerHeight?r.top-mh-6:r.bottom+6)+'px'}}
function closeDocMenu(){show($('docMenu'),false)}
function docPhotoReady(){return !employees.length||Object.prototype.hasOwnProperty.call(employees[0],'bank_doc_path')}
const DOC_KIND={id:{col:'id_doc_path',chk:'doc_id_submitted',label:'신분증'},bank:{col:'bank_doc_path',chk:'doc_bank_submitted',label:'통장사본'},dorm:{col:'dorm_doc_path',chk:'doc_dorm_submitted',label:'기숙사 계약서',chkOnUpload:true}}; // v207: 기숙사 계약서
function docHasPhoto(e,kind){return kind==='id'?!!(e.id_doc_path||e.id_document_url):kind==='dorm'?!!e.dorm_doc_path:!!e.bank_doc_path}
function docPhotoCell(e,kind){const k=DOC_KIND[kind];const ph=docHasPhoto(e,kind);
  const badge=ph?`<button type="button" class="b ok doc-view" data-docview="${kind}" data-id="${esc(e.id)}" title="사진 보기">${kind==='bank'?'통장':'있음'}</button>`:(kind==='bank'&&hasAccountNo(e))?`<span class="b ok" title="통장사본은 없고 계좌번호만 있음">계좌</span>`:'<span class="b no">없음</span>';
  const btns=`<button type="button" class="doc-ph-btn" data-docmenu="${kind}" data-id="${esc(e.id)}" title="${k.label} 사진" aria-label="${k.label} 사진 넣기">${CAM_SVG}</button>`;
  return `<div class="doc-ph">${badge}${docPhotoReady()?btns:''}</div>`}
async function compressImage(file){
  try{const bmp=await createImageBitmap(file);const max=1800;const r=Math.min(1,max/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.round(bmp.width*r);c.height=Math.round(bmp.height*r);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
    const b=await new Promise(res=>c.toBlob(res,'image/jpeg',0.85));return b||file}catch(e){return file}}
let docShotTarget=null;
function startDocShot(mode,id,kind){docShotTarget={id,kind};const inp=$(mode==='cam'?'docCamInput':'docPickInput');inp.value='';inp.click()}
async function onDocShotFile(e){const f=e.target.files[0];const t=docShotTarget;docShotTarget=null;if(!f||!t)return;
  const emp=employees.find(x=>x.id===t.id);if(!emp)return;const k=DOC_KIND[t.kind];
  if(!/^image\//.test(f.type||'image/'))return alert('사진 파일만 넣을 수 있습니다.');
  const cell=document.querySelector(`[data-docmenu="${t.kind}"][data-id="${CSS.escape(t.id)}"]`)?.closest('.doc-ph');if(cell)cell.innerHTML='<span class="b gy">올리는 중...</span>';
  try{const blob=await compressImage(f);const path=`${emp.id}/${t.kind}-${Date.now()}.jpg`;
    const {error}=await sb.storage.from(PRIVATE_BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false});if(error)throw error;
    const upd={[k.col]:path};if(k.chkOnUpload)upd[k.chk]=true;
    const {error:ue}=await sb.from(EMP_TABLE).update(upd).eq('id',emp.id);if(ue)throw ue;Object.assign(emp,upd);if(k.chkOnUpload&&currentEmployee&&currentEmployee.id===emp.id&&$('docDorm'))$('docDorm').checked=true;
  }catch(err){alert(`${k.label} 사진을 올리지 못했습니다: ${err.message||err}${/bucket|not found|row-level/i.test(String(err.message))?'\n(v010 SQL 설치가 필요할 수 있습니다)':''}`)}
  updateNavDocCount();renderDocsView();if(typeof empDocRender==='function')empDocRender()}
function openImageViewerUrl(url,title,filename){imageViewerUrl=url;imageViewerName=filename||'사진.jpg';$('imageViewerTitle').textContent=title||'사진 보기';$('imageViewerImg').src=url;$('imageViewer').classList.remove('hidden');$('imageViewer').setAttribute('aria-hidden','false')}
async function viewDocPhoto(id,kind){const e=employees.find(x=>x.id===id);if(!e)return;const k=DOC_KIND[kind];
  if(kind==='id'&&!e.id_doc_path&&e.id_document_url)return openImageViewerUrl(e.id_document_url,`${e.name} 신분증`,`${e.name}_신분증.jpg`);
  const {data,error}=await sb.storage.from(PRIVATE_BUCKET).createSignedUrl(e[k.col],600);if(error)return alert('사진을 열지 못했습니다: '+error.message);
  openImageViewerUrl(data.signedUrl,`${e.name} ${k.label}`,`${e.name}_${k.label}.jpg`)}
// ----- 피복 -----
async function loadUniform(){
  const [a,b]=await Promise.all([sb.from('erp_uniform_items').select('*'),sb.from('erp_uniform_sizes').select('employee_id,top_size,bottom_size,shoe_size,note')]);
  if(a.error||b.error){uniReady=false;return}
  uniItems=new Map((a.data||[]).map(r=>[uKey(r.employee_id,r.item),r]));uniSizes=new Map((b.data||[]).map(r=>[r.employee_id,r]));uniReady=true;p2Ready=!!(a.data&&a.data[0]&&Object.prototype.hasOwnProperty.call(a.data[0],'second_issued_on'));h2Ready=!!(a.data&&a.data[0]&&Object.prototype.hasOwnProperty.call(a.data[0],'second_hold'));
}
function uniPeople(){return activeInCompany().filter(e=>siteOf(e)==='대한전선').sort((a,b)=>groupOf(a).localeCompare(groupOf(b),'ko')||String(a.hire_date||'9999').localeCompare(String(b.hire_date||'9999'))||a.name.localeCompare(b.name,'ko'))} // v038: 큰 묶음(산업전선/포장) → 입사일순
function uniDefaultSize(id,item){const s=uniSizes.get(id);const k=UNI_SIZE_FROM[item];return s&&k?s[k]||'':''}
// ----- v031: 바지(하의)는 첫 장 지급 후 14일 뒤 2장째 -----
const PANTS=['여름상의','여름하의','춘추하의','겨울하의'] /* v034: 여름상의도 2장 */,PANTS_DAYS=14;let p2Ready=false,h2Ready=false /* v064: 2장째 보류 칸 */;
function pants2(r,item){if(!p2Ready||!PANTS.includes(item)||!r||r.status!=='지급')return null;if(r.second_issued_on)return {done:true};if(h2Ready&&r.second_hold)return {hold:true};if(!r.issued_on)return null;const due=addDaysISO(r.issued_on,PANTS_DAYS);return {done:false,due,late:due<=localDateKey(today())}}
function pants2List(people){const out=[];people.forEach(e=>PANTS.forEach(i=>{const r=uniItems.get(uKey(e.id,i));const p=pants2(r,i);if(p&&!p.done&&!p.hold)out.push({e,item:i,r,due:p.due,days:daysBetweenKeys(localDateKey(today()),p.due)})}));return out.sort((a,b)=>a.due.localeCompare(b.due)||a.e.name.localeCompare(b.e.name,'ko'))}
function daysBetweenKeys(a,b){const pa=isoParts(a),pb=isoParts(b);return Math.round((Date.UTC(pb.y,pb.m-1,pb.d)-Date.UTC(pa.y,pa.m-1,pa.d))/864e5)}
function renderPants2(people){const box=$('uniPants');if(!box)return;if(!p2Ready){box.innerHTML='';show(box,false);return}
  const all=pants2List(people),soon=all.filter(x=>x.days<=7);show(box,true);
  box.innerHTML=`<h3>2장째 줄 사람 <small>여름상의·하의, 첫 장 주고 ${PANTS_DAYS}일 뒤</small></h3>`+(soon.length?`<div class="p2-list">${soon.map(x=>`<div class="p2-row${x.days<=0?' late':''}"><b>${esc(x.e.name)}</b><span class="p2-dept">${esc(x.e.department||'')}</span><span>${esc(x.item)} ${esc(x.r.size||uniDefaultSize(x.e.id,x.item)||'')}</span><span class="p2-due">${x.days<0?`${-x.days}일 지남`:x.days===0?'오늘':`${x.days}일 뒤`} <small>${esc(x.due.slice(5).replace('-','/'))}</small></span><button type="button" class="ghost p2-give" data-p2-emp="${esc(x.e.id)}" data-p2-item="${esc(x.item)}">줬음</button></div>`).join('')}</div>`:'<div class="muted">이번 주에 줄 사람이 없습니다.</div>')+(all.length>soon.length?`<div class="muted p2-more">그 뒤 예정 ${all.length-soon.length}명</div>`:'')}
async function givePants2(id,item,date){const r=uniItems.get(uKey(id,item));if(!r)return;const d=date||localDateKey(today());
  const {data,error}=await sb.from('erp_uniform_items').update({second_issued_on:d}).eq('employee_id',id).eq('item',item).select().single();if(error)return alert('저장 실패: '+error.message);uniItems.set(uKey(id,item),data||{...r,second_issued_on:d});renderUniformView()}
function uniCell(id,item){const r=uniItems.get(uKey(id,item));if(!r)return {cls:'nr',label:'·',title:'기록 없음'};
  const size=r.size||'';if(r.status==='지급'){const p=pants2(r,item);
    if(p&&p.hold)return {cls:'h2',label:size||'1장',sub:'1',title:'1장 지급'+(r.issued_on?' '+r.issued_on:'')+' · 2장째 보류 (지금은 안 줘도 됨)'+(r.note?' · '+r.note:'')}; // v064
    if(p&&!p.done&&p.late)return {cls:'p2',label:size||'1장',sub:'1',title:`2장째 줄 날 ${p.due} (첫 장 ${r.issued_on})`};
    if(p&&!p.done)return {cls:'p1',label:size||'1장',sub:'1',title:`1장만 지급 (${r.issued_on||''}) · 2장째 줄 날 ${p.due}`}; // v047: 1장만 주면 주황
    return {cls:'ok',label:size||'✓',sub:p?(p.done?'2':'1'):'',title:'지급'+(r.issued_on?' '+r.issued_on:'')+(p?(p.done?` · 2장째 ${r.second_issued_on}`:` · 2장째 예정 ${p.due}`):'')}}
  if(r.status==='교체')return {cls:'wt',label:'교체',title:'교체 필요'+(r.note?' · '+r.note:'')};
  if(r.status==='보류')return {cls:'hd',label:size||'보류',title:'보류 (지금은 지급 안 해도 됨)'+(r.note?' · '+r.note:'')}; // v029
  return {cls:'no',label:size?size:'없음',title:'미지급'}}
function uniHasProblem(id){return UNI_ITEMS.some(i=>{const r=uniItems.get(uKey(id,i));return r&&r.status!=='지급'&&r.status!=='보류'})}
async function renderUniformView(){
  if(currentTab!=='피복')return;
  showErpView('uniformView');show($('addBtn'),false);
  if(uniReady===null){$('uniBody').innerHTML=`<tr><td colspan="${5+UNI_ITEMS.length}" class="dash-empty">불러오는 중...</td></tr>`;await loadUniform();if(currentTab!=='피복')return}
  show($('uniNotice'),uniReady===false);
  if(uniReady===false){$('uniNotice').textContent='피복 관리는 Supabase SQL(가나안ERP_v008_1_설치.sql)을 실행한 뒤 사용할 수 있습니다.';}
  const all=uniPeople();const groups=[...new Set(all.map(groupOf))];if(uniGroup!=='전체'&&!groups.includes(uniGroup))uniGroup='전체';
  $('uniGroups').innerHTML=['전체',...groups].map(g=>`<button type="button" data-uni-group="${esc(g)}" class="${g===uniGroup?'active':''}">${esc(g==='전체'?'전체':g.replace(/^대한전선 /,''))} ${g==='전체'?all.length:all.filter(e=>groupOf(e)===g).length}</button>`).join('');
  const inGroup=all.filter(e=>uniGroup==='전체'||groupOf(e)===uniGroup);
  const list=$('uniOnlyMissing').checked?inGroup.filter(e=>uniHasProblem(e.id)):inGroup;
  let no=0,wt=0,nr=0;const order={};
  inGroup.forEach(e=>UNI_ITEMS.forEach(i=>{const r=uniItems.get(uKey(e.id,i));if(!r){nr++;return}if(r.status==='지급'||r.status==='보류')return;if(r.status==='미지급')no++;else wt++;const sz=r.size||uniDefaultSize(e.id,i)||'사이즈 미정';((order[i]=order[i]||{})[sz]=order[i][sz]||[]).push(e.name)}));
  $('uniCards').innerHTML=`<div class="uni-card"><b>${inGroup.length}명</b><span>재직자</span></div><div class="uni-card red"><b>${no}건</b><span>미지급</span></div><div class="uni-card or"><b>${wt}건</b><span>교체 필요</span></div><div class="uni-card gy"><b>${nr}칸</b><span>기록 없음</span></div>`;
  renderPants2(inGroup);
  const oi=UNI_ITEMS.filter(i=>order[i]);
  $('uniOrder').innerHTML=`<h3>주문할 것 (미지급 + 교체)</h3>`+(oi.length?oi.map(i=>`<div><b>${esc(i)}</b> · ${Object.entries(order[i]).sort().map(([s,ns])=>`<span class="uni-ord">${esc(s)} ${ns.length}개 <small>(${ns.map(esc).join(', ')})</small></span>`).join(' ')}</div>`).join(''):'<div class="muted">주문할 것이 없습니다.</div>');
  $('uniHead').innerHTML='<tr><th>이름</th><th>부서</th><th>상의</th><th>하의</th><th>안전화</th>'+UNI_ITEMS.map(i=>`<th>${esc(i)}</th>`).join('')+'</tr>';
  const sz=(e,k)=>esc(uniSizes.get(e.id)?.[k]||'-');
  const gh=(e,i)=>{const g=groupOf(e);if(i&&groupOf(list[i-1])===g)return '';const n=list.filter(x=>groupOf(x)===g).length;return {g:g.replace(/^대한전선 /,''),n}};
  $('uniBody').innerHTML=list.length?list.map((e,ix)=>{const h=gh(e,ix);return (h?`<tr class="uni-grp"><td colspan="${5+UNI_ITEMS.length}">${esc(h.g)} <span>${h.n}명</span></td></tr>`:'')+`<tr><td class="uni-name"><button type="button" class="link-btn" data-uni-size="${esc(e.id)}">${esc(e.name)}</button></td><td class="uni-dept">${esc(e.department||'-')}</td><td class="uni-sz" data-uni-size="${esc(e.id)}">${sz(e,'top_size')}</td><td class="uni-sz" data-uni-size="${esc(e.id)}">${sz(e,'bottom_size')}</td><td class="uni-sz" data-uni-size="${esc(e.id)}">${sz(e,'shoe_size')}</td>`+UNI_ITEMS.map(i=>{const c=uniCell(e.id,i);return `<td><button type="button" class="uc ${c.cls}" title="${esc(i+' · '+c.title)}" data-uni-emp="${esc(e.id)}" data-uni-item="${esc(i)}">${esc(c.label)}${c.sub?`<i class="u2${c.sub==='2'?' d':''}">${c.sub}/2</i>`:''}</button></td>`}).join('')+'</tr>'}).join(''):`<tr><td colspan="${5+UNI_ITEMS.length}" class="dash-empty">${$('uniOnlyMissing').checked?'미지급·교체가 없습니다.':currentCompany==='세원'?'피복 관리는 대한전선만 씁니다.':'표시할 직원이 없습니다.'}</td></tr>`;
  $('uniMobile').innerHTML=list.length?list.map((e,ix)=>{const h=gh(e,ix);const H=h?`<div class="uni-grp-m">${esc(h.g)} <span>${h.n}명</span></div>`:'';const s=uniSizes.get(e.id)||{};return H+`<div class="uni-pc"><div class="uni-pc-h"><b>${esc(e.name)}</b><span>${esc(e.department||'')}</span></div><button type="button" class="uni-pc-s" data-uni-size="${esc(e.id)}">상의 ${esc(s.top_size||'-')} · 하의 ${esc(s.bottom_size||'-')} · 신발 ${esc(s.shoe_size||'-')} ✎</button><div class="uni-pc-its">`+UNI_ITEMS.map(i=>{const c=uniCell(e.id,i);const mark=c.cls==='ok'?'✓'+(c.sub?` ${c.sub}/2`:''):c.cls==='no'?'✗':c.cls==='wt'?'교체':c.cls==='p2'?'1/2':c.cls==='p1'?'1/2':c.cls==='hd'?'보류':c.cls==='h2'?'1/2 보류':'·';return `<button type="button" class="uc ${c.cls}" data-uni-emp="${esc(e.id)}" data-uni-item="${esc(i)}">${esc(i)} ${mark}</button>`}).join('')+'</div></div>'}).join(''):'<div class="empty">표시할 직원이 없습니다.</div>';
}
let uniEditing=null;
function openUniItem(id,item){if(!uniReady)return alert('먼저 v008 SQL을 설치하세요.');const e=employees.find(x=>x.id===id);if(!e)return;const r=uniItems.get(uKey(id,item))||{};uniEditing={kind:'item',id,item};
  $('uniModalTitle').textContent=`${e.name} · ${item}`;
  const st=r.status||'지급';
  $('uniModalBody').innerHTML=`<div class="uni-status">${['지급','미지급','교체','보류'].map(s=>`<label class="uni-st ${s==='지급'?'ok':s==='미지급'?'no':s==='교체'?'wt':'hd'}"><input type="radio" name="uniSt" value="${s}" ${s===st?'checked':''}> ${s==='교체'?'교체 필요':s}</label>`).join('')}</div>
  <div class="form-grid uni-form"><label>사이즈<input id="uniSize" value="${esc(r.size??uniDefaultSize(id,item))}" placeholder="예: 105, XL, 260"></label><label>지급일<input id="uniDate" type="date" value="${esc(r.issued_on||'')}"></label>${p2Ready&&PANTS.includes(item)?`<div class="wide uni-cnt"><label class="uni-cn"><input type="radio" name="uniCnt" value="1" ${r.second_issued_on||(h2Ready&&r.second_hold)?'':'checked'}> 1장 지급<small>${r.issued_on&&!r.second_issued_on?' · 2장째 예정 '+esc(addDaysISO(r.issued_on,PANTS_DAYS).slice(5).replace('-','/')):''}</small></label><label class="uni-cn"><input type="radio" name="uniCnt" value="2" ${r.second_issued_on?'checked':''}> 2장 지급</label>${h2Ready?`<label class="uni-cn h2"><input type="radio" name="uniCnt" value="h" ${!r.second_issued_on&&r.second_hold?'checked':''}> 2장지급 보류</label>`:''}</div><label id="uniDate2Wrap" class="${r.second_issued_on?'':'hidden'}">2장째 지급일 <small class="muted">(모르면 비워 두기)</small><input id="uniDate2" type="date" value="${esc(r.second_issued_on||'')}"></label>`:''}<label class="wide">메모<input id="uniNote" value="${esc(r.note||'')}" placeholder="예: 사이즈 작음, 찢어짐"></label></div>
  ${r.updated_at?`<p class="muted uni-upd">마지막 수정 ${esc(fmtDT(r.updated_at))}</p>`:''}`;
  document.querySelectorAll('input[name="uniCnt"]').forEach(x=>x.onchange=()=>show($('uniDate2Wrap'),x.value==='2'&&x.checked));
  show($('uniModal'),true)}
function openUniSizes(id){if(!uniReady)return alert('먼저 v008 SQL을 설치하세요.');const e=employees.find(x=>x.id===id);if(!e)return;const s=uniSizes.get(id)||{};uniEditing={kind:'size',id};
  $('uniModalTitle').textContent=`${e.name} · 기본 사이즈`;
  $('uniModalBody').innerHTML=`<div class="form-grid uni-form"><label>상의<input id="uniTop" value="${esc(s.top_size||'')}" placeholder="예: 105"></label><label>하의<input id="uniBottom" value="${esc(s.bottom_size||'')}" placeholder="예: 34"></label><label>안전화<input id="uniShoe" value="${esc(s.shoe_size||'')}" placeholder="예: 260"></label><label class="wide">메모<input id="uniSizeNote" value="${esc(s.note||'')}"></label></div><p class="muted">새 품목을 지급할 때 이 사이즈가 먼저 채워집니다.</p>`;
  show($('uniModal'),true)}
function closeUni(){show($('uniModal'),false);uniEditing=null}
async function saveUni(){const ed=uniEditing;if(!ed)return;const btn=$('uniModalSave');btn.disabled=true;
  try{
    if(ed.kind==='item'){const status=document.querySelector('input[name="uniSt"]:checked')?.value||'지급';let date=$('uniDate').value||null;
      const prev=uniItems.get(uKey(ed.id,ed.item));if(status==='지급'&&!date&&prev?.status!=='지급')date=localDateKey(today());
      const row={employee_id:ed.id,item:ed.item,size:$('uniSize').value.trim()||null,status,issued_on:date,note:$('uniNote').value.trim()||null};if($('uniDate2')){const cnt=document.querySelector('input[name="uniCnt"]:checked')?.value;const two=cnt==='2';if(h2Ready)row.second_hold=cnt==='h';let d2=$('uniDate2').value||null;if(two&&!d2){const due=date?addDaysISO(date,PANTS_DAYS):'';const t=localDateKey(today());d2=due&&due<=t?due:(date||t)}row.second_issued_on=two?d2:null}
      const {data,error}=await sb.from('erp_uniform_items').upsert(row,{onConflict:'employee_id,item'}).select().single();if(error)throw error;uniItems.set(uKey(ed.id,ed.item),data||row)}
    else{const row={employee_id:ed.id,top_size:$('uniTop').value.trim()||null,bottom_size:$('uniBottom').value.trim()||null,shoe_size:$('uniShoe').value.trim()||null,note:$('uniSizeNote').value.trim()||null};
      const {data,error}=await sb.from('erp_uniform_sizes').upsert(row,{onConflict:'employee_id'}).select().single();if(error)throw error;uniSizes.set(ed.id,data||row)}
    closeUni();renderUniformView();
  }catch(e){alert('저장 실패: '+(e.message||e)+(/status_check/.test(String(e.message))?'\n(\'보류\'는 v029 SQL을 실행한 뒤 쓸 수 있습니다)':''))}finally{btn.disabled=false}}
async function exportUniform(){
  if(!window.ExcelJS)return alert('엑셀 기능을 불러오지 못했습니다.');
  const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('피복 현황');
  ws.columns=[{header:'이름',width:10},{header:'회사·묶음',width:14},{header:'부서',width:14},{header:'상의',width:7},{header:'하의',width:7},{header:'안전화',width:7},...UNI_ITEMS.map(i=>({header:i,width:10}))];
  const fill={ok:'FFDCFCE7',no:'FFFEE2E2',wt:'FFFEF3C7',hd:'FFE5E7EB'};
  uniPeople().forEach(e=>{const s=uniSizes.get(e.id)||{};const row=ws.addRow([e.name,groupOf(e),e.department||'',s.top_size||'',s.bottom_size||'',s.shoe_size||'',...UNI_ITEMS.map(i=>{const r=uniItems.get(uKey(e.id,i));return r?`${r.size?r.size+' ':''}${r.status}`:''})]);
    UNI_ITEMS.forEach((i,k)=>{const r=uniItems.get(uKey(e.id,i));const c=r?(r.status==='지급'?'ok':r.status==='미지급'?'no':r.status==='보류'?'hd':'wt'):null;if(c)row.getCell(7+k).fill={type:'pattern',pattern:'solid',fgColor:{argb:fill[c]}}})});
  ws.getRow(1).font={bold:true};ws.views=[{state:'frozen',ySplit:1,xSplit:1}];
  const buf=await wb.xlsx.writeBuffer();const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf]));a.download=`피복현황_${localDateKey(today())}.xlsx`;document.body.appendChild(a);a.click();a.remove();
}
function initUniform(){
  $('uniformView').addEventListener('click',e=>{const g=e.target.closest('[data-uni-group]');if(g){uniGroup=g.dataset.uniGroup;renderUniformView();return}
    const g2=e.target.closest('[data-p2-emp]');if(g2){givePants2(g2.dataset.p2Emp,g2.dataset.p2Item);return}
    const it=e.target.closest('[data-uni-item]');if(it){openUniItem(it.dataset.uniEmp,it.dataset.uniItem);return}
    const sz=e.target.closest('[data-uni-size]');if(sz)openUniSizes(sz.dataset.uniSize)});
  $('uniOnlyMissing').onchange=renderUniformView;$('uniExport').onclick=()=>exportUniform().catch(e=>alert('엑셀 만들기 실패: '+e.message));
  $('uniModalClose').onclick=closeUni;$('uniModalCancel').onclick=closeUni;$('uniModalSave').onclick=saveUni;
  $('uniModal').addEventListener('click',e=>{if(e.target===$('uniModal'))closeUni()});
  $('site').addEventListener('change',fillDeptDatalist);
}
// ----- 부서 관리 화면 이벤트 (v009) -----
async function addDeptInline(form){
  if(!deptReady)return deptToast('부서 추가는 v008 SQL을 설치한 뒤 사용할 수 있습니다.',true);
  const g=form.closest('.dept-group');const site=g.dataset.site,parent=g.dataset.parent||null;const inp=form.querySelector('input');const name=inp.value.trim();if(!name)return inp.focus();
  if(deptRows.some(r=>r.site===site&&r.name===name)||employees.some(e=>siteOf(e)===site&&String(e.department||'').trim()===name))return deptToast('이미 있는 부서입니다.',true);
  const max=Math.max(0,...deptRows.filter(r=>r.site===site&&(r.parent||null)===parent&&r.sort_no<9999).map(r=>r.sort_no));
  const {error}=await sb.from('erp_departments').insert({site,name,parent,sort_no:max+1});
  if(error)return deptToast('추가 실패: '+error.message,true);
  deptToast(`'${name}' 부서를 추가했습니다.`);await loadDepartments();renderDeptView();
  [...$('deptList').querySelectorAll('.dept-group')].find(x=>x.dataset.site===site&&x.dataset.parent===(parent||''))?.querySelector('.dept-add input')?.focus();
}
async function changeDeptParent(site,name,parent){
  const {error}=await sb.from('erp_departments').upsert({site,name,parent,sort_no:9999},{onConflict:'site,name'});if(error)return deptToast('변경 실패: '+error.message,true);
  deptToast(`'${name}' → ${parent}`);await loadDepartments();renderDeptView();
}
async function deleteDept(site,name){
  if(!confirm(`빈 부서 '${name}'을(를) 지울까요?`))return;
  const {error}=await sb.from('erp_departments').delete().eq('site',site).eq('name',name);
  if(error)return deptToast(/permission|42501/.test(error.message+error.code)?'지우기는 v009 SQL을 설치한 뒤 됩니다.':'지우기 실패: '+error.message,true);
  await loadDepartments();renderDeptView();
}
function initDeptView(){
  const box=$('deptList');
  box.addEventListener('click',e=>{const row=e.target.closest('.dept-row');if(!row)return;
    if(e.target.closest('.dept-del'))deleteDept(row.dataset.site,row.dataset.name)});
  box.addEventListener('change',e=>{const row=e.target.closest('.dept-row');if(!row)return;
    if(e.target.classList.contains('dept-name'))renameDept(row.dataset.site,e.target.dataset.old,e.target.value);
    else if(e.target.classList.contains('dept-parent'))changeDeptParent(row.dataset.site,row.dataset.name,e.target.value)});
  box.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.classList.contains('dept-name')){e.preventDefault();e.target.blur()}if(e.key==='Escape'&&e.target.classList.contains('dept-name')){e.target.value=e.target.dataset.old;e.target.blur()}});
  box.addEventListener('submit',e=>{const f=e.target.closest('.dept-add');if(f){e.preventDefault();addDeptInline(f)}});
}

$('photoPreview').onclick=()=>openImageViewerFromPreview('photoPreview','직원 사진',`${currentEmployee?.name||'직원'}_사진.jpg`);
$('idDocPreview').onclick=()=>openImageViewerFromPreview('idDocPreview','신분증 / 여권',`${currentEmployee?.name||'직원'}_신분증여권.jpg`);
if($('imageViewerClose'))$('imageViewerClose').onclick=closeImageViewer;
if($('imageViewerCloseBottom'))$('imageViewerCloseBottom').onclick=closeImageViewer;
if($('imageViewerSave'))$('imageViewerSave').onclick=saveViewedImage;
if($('imageViewer'))$('imageViewer').addEventListener('click',e=>{if(e.target===$('imageViewer'))closeImageViewer()});
document.addEventListener('keydown',e=>{const v=$('imageViewer');if(e.key==='Escape'&&v&&!v.classList.contains('hidden'))closeImageViewer()});


$('calendarPrev').onclick=()=>{calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()-1,1);renderCalendar()};
$('calendarNext').onclick=()=>{calendarMonth=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,1);renderCalendar()};
$('calendarToday').onclick=()=>{const n=new Date();calendarMonth=new Date(n.getFullYear(),n.getMonth(),1);renderCalendar()};
$('calendarTypeFilter').onchange=e=>{calendarTypeFilter=e.target.value;renderCalendar()};
$('calendarAddBtn').onclick=()=>openCalendarEventModal();
$('calendarEventClose').onclick=closeCalendarEventModal;
$('calendarEventCancel').onclick=closeCalendarEventModal;
$('calendarEventForm').onsubmit=saveCalendarEvent;
$('calendarEventDelete').onclick=deleteCalendarEvent;
$('calendarEventModal').addEventListener('click',e=>{if(e.target===$('calendarEventModal'))closeCalendarEventModal()});

$('contractAutoBtn').onclick=autoGenerateContracts;
$('contractAddBtn').onclick=addContractHistoryRow;
$('hireDate').addEventListener('change',()=>{updateHandoverVisibility();refreshAnnualLeaveSummary()});
$('annualLeaveAutoBtn').onclick=autoGenerateAnnualLeave;
$('annualLeaveGrantedInput').addEventListener('input',()=>refreshAnnualLeaveSummary({preserveGrantedInput:true,preserveExtraInput:true}));
$('annualLeaveCarryoverInput').addEventListener('input',()=>refreshAnnualLeaveSummary({preserveGrantedInput:true,preserveExtraInput:true}));
$('calendarEventType').addEventListener('change',()=>{updateCalendarLeaveFields();syncAnnualLeaveTitle();syncLeaveDaysFromRange()}); // v093: 날짜 먼저 고르고 종류를 연차로 바꿔도 사용일수 자동
$('calendarLeaveEmployee').addEventListener('change',syncAnnualLeaveTitle);
['calendarLateKind','calendarLateHours'].forEach(id=>$(id).addEventListener('change',syncAnnualLeaveTitle));
// v080: 회사 바꾸면 직원 목록 다시, 시작일 바꾸면 종료일도 따라감(종료일을 따로 늦게 잡은 경우는 그대로)
$('calendarEventSite').addEventListener('change',()=>{const cur=$('calendarLeaveEmployee').value;const keep=currentCalendarEvent&&String(currentCalendarEvent.employee_id||'')===String(cur)?cur:'';populateLeaveEmployeeSelect(keep);if(cur&&[...$('calendarLeaveEmployee').options].some(o=>o.value===cur))$('calendarLeaveEmployee').value=cur});
$('calendarEventStart').addEventListener('change',()=>{const st=$('calendarEventStart').value,en=$('calendarEventEnd').value;if(!en||en===calendarStartPrev||en<st)$('calendarEventEnd').value=st;calendarStartPrev=st});
// v085: 연차 기간을 바꾸면 사용일수를 기간의 평일 수로 자동 맞춤(10-01~10-02 = 2일, 주말 뺌). 숫자는 손으로 고칠 수 있음
function leaveRangeDays(st,en){const a=parseDate(st),b=parseDate(en||st);if(!a||!b||b<a)return 1;let n=0;for(const d=new Date(a);d<=b;d.setDate(d.getDate()+1)){const w=d.getDay();if(w!==0&&w!==6)n++}return Math.max(1,n)} // 평일(월~금)만 셈
function syncLeaveDaysFromRange(){if($('calendarEventType').value!=='연차')return;$('calendarLeaveDays').value=String(leaveRangeDays($('calendarEventStart').value,$('calendarEventEnd').value))}
$('calendarEventStart').addEventListener('change',syncLeaveDaysFromRange);
$('calendarEventStart').addEventListener('change',()=>{const cur=$('calendarLeaveEmployee').value;populateLeaveEmployeeSelect(cur);if(cur&&![...$('calendarLeaveEmployee').options].some(o=>o.value===cur))$('calendarLeaveEmployee').value=''}); // v127: 날짜 바꾸면 그날 다니던 퇴사자도 목록에
$('calendarEventEnd').addEventListener('change',syncLeaveDaysFromRange);
$('leaveHistorySearch').addEventListener('input',renderAnnualLeaveHistory);
$('leaveHistoryYear').addEventListener('change',renderAnnualLeaveHistory);
$('nationalityLocal').addEventListener('change',()=>setNationality('local',{clearVisa:true}));
$('nationalityForeign').addEventListener('change',()=>setNationality('foreign'));
$('contractStageClose').onclick=closeContractStageModal;
$('contractStageCancel').onclick=closeContractStageModal;
$('contractStageModal').addEventListener('click',e=>{if(e.target===$('contractStageModal'))closeContractStageModal()});
$('contractStageButtons').addEventListener('click',e=>{const b=e.target.closest('[data-contract-stage]');if(b)applyContractStage(b.dataset.contractStage)});
$('logoutBtn').onclick=()=>sb.auth.signOut();$('addBtn').onclick=openNew;$('closeModal').onclick=closeModal;$('cancelModal').onclick=closeModal;$('employeeForm').onsubmit=saveEmployee;$('photoDeleteBtn').onclick=deletePhoto;$('idDocDeleteBtn').onclick=deleteIdDocument;$('terminateBtn').onclick=terminate;$('restoreBtn').onclick=restore;$('deleteBtn').onclick=permanentDelete;$('exportBtn').onclick=exportExcel;$('searchInput').oninput=render;document.querySelectorAll('#tabs button').forEach(b=>b.onclick=()=>{listFilter='';if(b.dataset.site==='피복')uniReady=null;goTab(b.dataset.site)});function goTab(tab){document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('active',x.dataset.site===tab));currentTab=tab;window.scrollTo(0,0);if((currentTab==='달력'||currentTab==='연차현황')&&!calendarEvents.length&&!calendarLoadError)loadCalendarEvents(true).then(()=>currentTab==='달력'?renderCalendar():renderAnnualLeaveHistory());else render()}function previewSelectedImage(inputId,otherInputId,previewId){const input=$(inputId);const other=$(otherInputId);input.onchange=e=>{const f=e.target.files[0];if(!f)return;if(other)other.value='';const u=URL.createObjectURL(f);$(previewId).innerHTML=`<img src="${u}">`;};}
previewSelectedImage('photoFile','photoCameraFile','photoPreview');
previewSelectedImage('photoCameraFile','photoFile','photoPreview');
previewSelectedImage('idDocFile','idDocCameraFile','idDocPreview');
previewSelectedImage('idDocCameraFile','idDocFile','idDocPreview');
['notes','workHistory'].forEach(id=>$(id).addEventListener('input',e=>autoGrow(e.target)));resizeMemoFields();
$('site').addEventListener('change',syncReferralBox);$('interviewRoute').addEventListener('input',syncReferralBox);['hireDate','referralPaid'].forEach(id=>$(id)?.addEventListener('change',syncReferralBox)); // v070
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredPrompt=e;show($('installBtn'))});$('installBtn').onclick=async()=>{if(deferredPrompt){deferredPrompt.prompt();await deferredPrompt.userChoice;deferredPrompt=null;show($('installBtn'),false)}};
if('serviceWorker'in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
initErp();
initEmpModal();
initUniform();
initDeptView();
initListView();
initLeaveView();
init();
// ----- v020: 신분증 여러 장 한번에 넣기 (파일 이름 = 직원 이름) -----
let bulkIdPlan=[];
function openBulkId(){if(!docPhotoReady())return alert('신분증 사진 기능은 v010 SQL 설치 뒤 사용할 수 있습니다.');bulkIdPlan=[];$('bulkIdFiles').value='';$('bulkIdList').innerHTML='';$('bulkIdMsg').textContent='';$('bulkIdGo').disabled=true;show($('bulkIdModal'),true)}
function bulkNameOf(f){return String(f.name||'').replace(/\.[^.]+$/,'').replace(/[\s_-]*(신분증|\(\d+\)|\d+)$/,'').replace(/\s+/g,'').trim()}
function bulkKind(){return document.querySelector('input[name="bulkKind"]:checked')?.value||'id'}
function onBulkIdFiles(e){const files=[...e.target.files];const face=bulkKind()==='face';const pool=employees.filter(inCompany);
  bulkIdPlan=files.map(f=>{const n=bulkNameOf(f);let hits=pool.filter(x=>String(x.name||'').replace(/\s+/g,'')===n);if(hits.length>1){const act=hits.filter(x=>!isTerminated(x));if(act.length===1)hits=act}
    const emp=hits.length===1?hits[0]:null;let st,cls;
    if(!hits.length){st='이름 못 찾음';cls='no'}else if(hits.length>1){st=`같은 이름 ${hits.length}명 → 건너뜀`;cls='no'}else if(face?emp.photo_url:emp.id_doc_path){st='이미 있음 → 건너뜀';cls='gy'}else{st='넣을 예정';cls='ok'}
    return {file:f,name:n,emp:cls==='ok'?emp:null,info:emp,st,cls,face}});
  bulkIdPlan.sort((a,b)=>(a.cls!=='ok')-(b.cls!=='ok')||a.name.localeCompare(b.name,'ko'));
  drawBulkId()}
function drawBulkId(){const n=bulkIdPlan.filter(p=>p.emp).length;
  $('bulkIdList').innerHTML=bulkIdPlan.length?`<table class="erp-table"><thead><tr><th>파일</th><th>직원</th><th>상태</th></tr></thead><tbody>${bulkIdPlan.map(p=>`<tr><td>${esc(p.file.name)}</td><td>${p.info?esc(p.info.name)+' <small class="muted">'+esc(siteOf(p.info))+(isTerminated(p.info)?' · 퇴사':'')+'</small>':'-'}</td><td><span class="b ${p.cls}">${esc(p.st)}</span></td></tr>`).join('')}</tbody></table>`:'';
  $('bulkIdMsg').textContent=bulkIdPlan.length?`${bulkIdPlan.length}장 중 ${n}장 넣을 수 있음`:'';$('bulkIdGo').disabled=!n}
async function runBulkId(){const btn=$('bulkIdGo');btn.disabled=true;let ok=0,bad=0;
  for(const p of bulkIdPlan){if(!p.emp)continue;p.st='올리는 중...';p.cls='gy';drawBulkId();btn.disabled=true;
    try{const blob=await compressImage(p.file);
      if(p.face){const path=`${p.emp.id}/${Date.now()}-face.jpg`;const {error}=await sb.storage.from(PHOTO_BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false,cacheControl:'0'});if(error)throw error;
        const url=sb.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;const {error:ue}=await sb.from(EMP_TABLE).update({photo_url:url}).eq('id',p.emp.id);if(ue)throw ue;p.emp.photo_url=url}
      else{const path=`${p.emp.id}/id-${Date.now()}.jpg`;
      const {error}=await sb.storage.from(PRIVATE_BUCKET).upload(path,blob,{contentType:'image/jpeg',upsert:false});if(error)throw error;
      const {error:ue}=await sb.from(EMP_TABLE).update({id_doc_path:path}).eq('id',p.emp.id);if(ue)throw ue;p.emp.id_doc_path=path}p.st='완료';p.cls='ok';ok++}
    catch(err){p.st='실패: '+(err.message||err);p.cls='no';bad++}
    p.emp=null}
  drawBulkId();$('bulkIdMsg').textContent=`완료 ${ok}장${bad?` · 실패 ${bad}장 (다시 고르면 실패한 것만 넣을 수 있어요)`:''}`;updateNavDocCount();renderDocsView()}
// ───── v024 가나안요청 연동 (관리자) ─────
let linkData=null;
const LINK_RESULT={'반영':['ok','반영'],'이미있음':['gy','이미 있음'],'확인필요':['wt','확인 필요'],'넘김':['gy','넘김'],'취소됨':['no','가나안요청에서 취소'],'취소확인':['gy','취소 확인함']};
function linkMsg(t,isErr){const el=$('linkMsg');el.textContent=t;el.style.color=isErr?'#b91c1c':'';show(el,!!t)}
function linkEmpLabel(id){const e=employees.find(x=>x.id===id);return e?`${e.name} · ${siteOf(e)}${e.department?' '+e.department:''}`:'-'}
function linkTarget(r){
  if(r.result==='반영')return r.kind==='피복'?`피복 관리 · ${r.item}${r.size?' '+r.size:''} 지급${r.reason?' ('+r.reason+')':''}`:r.kind==='근무'?`공유달력 · ${r.leave_type}`:`공유달력 · 연차 ${Number(r.leave_days)}일`;
  return r.reason||LINK_RESULT[r.result]?.[1]||r.result}
function linkOptions(r){const k=String(r.person||'').replace(/\s+/g,'');const act=employees.filter(e=>!isTerminated(e));
  const same=act.filter(e=>e.name.replace(/\s+/g,'')===k);const rest=act.filter(e=>!same.includes(e)).sort((a,b)=>a.name.localeCompare(b.name,'ko'));
  const o=e=>`<option value="${esc(e.id)}">${esc(e.name)} · ${esc(siteOf(e))}${e.department?' '+esc(e.department):''}</option>`;
  return `<option value="">직원 고르기…</option>${same.length?`<optgroup label="같은 이름">${same.map(o).join('')}</optgroup>`:''}<optgroup label="재직자 전체">${rest.map(o).join('')}</optgroup>`}
async function refreshLinkCount(){try{const d=await api('/api/link/status',{});linkData=d;const n=d.open.length;$('navLinkCount').textContent=n;show($('navLinkCount'),n>0)}catch(e){show($('navLinkCount'),false)}}
async function renderLinkView(fetchNew=true){
  if(currentTab!=='연동')return;
  showErpView('linkView');show($('addBtn'),false);
  if(myAccount?.role!=='관리자'){$('linkOpen').innerHTML='<tr><td colspan="5">admin만 볼 수 있습니다.</td></tr>';return}
  if(fetchNew||!linkData){$('linkState').textContent='불러오는 중...';try{linkData=await api('/api/link/status',{})}catch(e){$('linkState').textContent=e.message;$('linkOpen').innerHTML='';$('linkRecent').innerHTML='';$('linkCards').innerHTML='';return}}
  const d=linkData,st=d.state||{};
  $('linkState').innerHTML=!d.configured?'<span class="b no">아직 연결 안 됨</span> Cloudflare에 가나안요청 키(REQ_SUPABASE_KEY)를 넣어야 가져올 수 있습니다.'
    :`<b>마지막으로 가져온 시각</b> ${esc(st.last_run_at?new Date(st.last_run_at).toLocaleString('ko-KR',{month:'long',day:'numeric',hour:'numeric',minute:'2-digit'}):'아직 없음')} ${st.last_message?`<span class="${st.last_ok===false?'err':'muted'}">(${esc(st.last_message)})</span>`:''}`;
  const ym=ymdLocal(today()).slice(0,7),thisMonth=d.recent.filter(r=>String(r.source_date||'').startsWith(ym)||String(r.updated_at||'').startsWith(ym));
  const cnt=(k,res)=>thisMonth.filter(r=>r.kind===k&&res.includes(r.result)).length;
  $('linkCards').innerHTML=`<div class="uni-card"><b style="color:#166534">${cnt('피복',['반영'])}건</b><span>피복 반영 (이번 달)</span></div><div class="uni-card"><b style="color:#166534">${cnt('연차',['반영'])+cnt('근무',['반영'])}건</b><span>연차·특근·잔업 반영 (이번 달)</span></div><div class="uni-card or"><b>${d.open.length}건</b><span>확인 필요</span></div><div class="uni-card gy"><b>${thisMonth.filter(r=>r.result==='넘김').length}건</b><span>넘기지 않음 (이번 달)</span></div>`;
  $('navLinkCount').textContent=d.open.length;show($('navLinkCount'),d.open.length>0);
  $('linkOpen').innerHTML=d.open.map(r=>`<tr><td>${esc(String(r.source_date||'').slice(5))}</td><td>${esc(r.kind)}</td><td>${esc(r.content||'')}</td><td><b>${esc(r.person||'')}</b></td><td><span class="b ${r.result==='취소됨'?'no':'wt'}">${esc(r.result==='취소됨'?(r.reason||'').split(' · ')[0]:r.reason||'확인 필요')}</span>${r.result==='취소됨'&&r.employee_id?`<br><small>${esc(linkEmpLabel(r.employee_id))} · ERP 기록은 그대로 있음</small>`:''}</td>
    <td><div class="acc-actions">${r.result==='취소됨'?`<button type="button" class="ghost" data-link-ack="${r.id}">확인함</button>`:`<select data-link-emp="${r.id}">${linkOptions(r)}</select><button type="button" class="success" data-link-resolve="${r.id}">반영</button><button type="button" class="ghost" data-link-skip="${r.id}">넘기지 않기</button>`}</div></td></tr>`).join('')||'<tr><td colspan="5" class="dash-empty">확인할 것이 없습니다.</td></tr>';
  const hide=$('linkHideSkip').checked,rows=d.recent.filter(r=>!hide||r.result!=='넘김');
  $('linkRecent').innerHTML=rows.map(r=>{const [c,l]=LINK_RESULT[r.result]||['gy',r.result];return `<tr><td>${esc(String(r.source_date||'').slice(5))}</td><td>${esc(r.kind)}</td><td>${r.employee_id?esc(linkEmpLabel(r.employee_id)):`<small>${esc(r.person||'')}</small>`}</td><td>${esc(r.content||'')}</td><td><span class="b ${c}">${esc(r.result==='반영'?linkTarget(r):l)}</span>${r.result!=='반영'&&r.reason?` <small>${esc(r.reason)}</small>`:''}</td></tr>`}).join('')||'<tr><td colspan="5" class="dash-empty">아직 가져온 기록이 없습니다.</td></tr>';
}
function ymdLocal(d){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
$('linkHideSkip').onchange=()=>renderLinkView(false);
$('linkRunBtn').onclick=async()=>{const b=$('linkRunBtn');b.disabled=true;b.textContent='가져오는 중...';linkMsg('');
  try{const r=await api('/api/link/run',{});linkMsg(r.skipped?r.message:'가져오기 끝: '+r.message);uniReady=null;await loadCalendarEvents(true)}catch(e){linkMsg(e.message,true)}
  b.disabled=false;b.textContent='지금 가져오기';renderLinkView()};
$('linkOpen').onclick=async e=>{const b=e.target.closest('button');if(!b)return;
  try{
    if(b.dataset.linkResolve){const id=b.dataset.linkResolve;const emp=document.querySelector(`[data-link-emp="${id}"]`).value;if(!emp)return alert('직원을 골라주세요.');
      const r=linkData.open.find(x=>String(x.id)===id);if(!confirm(`'${r.person}' → ${linkEmpLabel(emp)}\n이 직원으로 반영할까요? 다음부터 '${r.person}'은(는) 이 직원으로 자동 반영됩니다.`))return;
      const res=await api('/api/link/resolve',{id:Number(id),employee_id:emp});linkMsg(res.result==='반영'?'반영했습니다.':'처리했습니다: '+(res.reason||res.result));uniReady=null;await loadCalendarEvents(true)}
    else if(b.dataset.linkSkip){if(!confirm('이 건은 ERP에 넣지 않고 넘길까요?'))return;await api('/api/link/skip',{id:Number(b.dataset.linkSkip)});linkMsg('넘겼습니다.')}
    else if(b.dataset.linkAck){await api('/api/link/ack',{id:Number(b.dataset.linkAck)});linkMsg('확인함으로 표시했습니다. ERP 기록은 필요하면 피복 관리·공유달력에서 직접 고쳐주세요.')}
    renderLinkView();
  }catch(err){linkMsg(err.message,true)}};

// ----- v032: 서명 만들기 (한글 서명 양식과 같은 카드 → PNG 저장) -----
// v041: 회사 두 곳(가나안산업·시온산업). 회사마다 로고·기본 주소가 다름
const SIGN_COMPANIES={'가나안':{label:'(주)가나안산업',logo:'erp-sign-logo.png',email:'이름@canaan-one.com',fixed:{tel:'031) 617-9366',fax:'031) 617-9367',office:'경기 평택시 평택 5로 20번길 37, 광안빌딩 3F',factory:'경기 평택시 산단로 52번길 45'}},
  '시온':{label:'(주)시온산업',logo:'erp-sign-logo-zion.png',email:'이름@zion-one.com',fixed:{tel:'031) 617-9366',fax:'031) 617-9367',office:'충남 당진시 참샘물길 50, 202호',factory:'경기 평택시 산단로 52번길 45'}}};
const SIGN_FIXED_DEFAULT=SIGN_COMPANIES['가나안'].fixed;
function signCo(c){return SIGN_COMPANIES[c]?c:'가나안'}
function signCompanyNow(){return signCo($('signCompany')?.value)}
const SIGN_FIXED_IDS={tel:'signTel',fax:'signFax',office:'signOffice',factory:'signFactory'};
const SIGN_FONT="'Malgun Gothic','맑은 고딕','Apple SD Gothic Neo','Noto Sans KR','Noto Sans CJK KR',sans-serif";
let signLogos={},signBound=false,signHasCompany=false,signSaved=[],signSavedReady=null,signEditId=null,signHasAddr=false;
function signFixKey(c){return signCo(c)==='가나안'?'erpSignFixed':'erpSignFixed_'+signCo(c)}
function signFixed(c){c=signCo(c||signCompanyNow());let o={};try{o=JSON.parse(localStorage.getItem(signFixKey(c))||'{}')||{}}catch(e){}if(o.office)o.office=String(o.office).replace('참샘울길','참샘물길');return {...SIGN_COMPANIES[c].fixed,...o}}
function signData(){const v=id=>($(id)?.value||'').trim();return {company:signCompanyNow(),team:v('signTeam'),title:v('signTitle'),name:v('signName'),mobile:v('signMobile'),email:v('signEmail'),tel:v('signTel'),fax:v('signFax'),office:v('signOffice'),factory:v('signFactory')}}
const SIGN_OUT_SCALE=1; // v045: 저장·복사 사진 크기(가로 약 600px). 화면 미리보기는 선명하게 3배
function drawSignCard(cv,d,scale){
  const S=scale||3,H=150,logo=signLogos[signCo(d.company)];let lh=124,lw=logo?logo.naturalWidth*lh/logo.naturalHeight:143;if(lw>170){lh=lh*170/lw;lw=170}
  const m=document.createElement('canvas').getContext('2d'),f=(sz,w)=>`${w} ${sz}px ${SIGN_FONT}`;
  const line1=[d.team,d.title].filter(Boolean).join(' / ');
  const name=String(d.name||'').replace(/\s+/g,'').split('').join(' ');
  const tfm=[d.tel&&'T : '+d.tel,d.fax&&'F : '+d.fax,d.mobile&&'M : '+d.mobile].filter(Boolean).join('    ');
  const rows=[[line1,28,13,700],[name,53,19,800],[tfm,81,14,500]];
  // v040: E-mail·사무소·공장은 라벨 칸 너비를 맞춰 ':' 과 내용이 한 줄(세로)로 맞게
  const lab=[[d.email,'E-mail',105,500],[d.office,'사무소',123,700],[d.factory,'공장',141,700]].filter(r=>r[0]);
  let LW=0;lab.forEach(r=>{m.font=f(12,r[3]);LW=Math.max(LW,m.measureText(r[1]==='공장'?'사무소':r[1]).width)});
  m.font=f(12,700);const CW=m.measureText(' : ').width;
  const lx=Math.round(12+lw+12)+.5,x=lx+14;
  let tw=0;rows.forEach(r=>{if(r[0]){m.font=f(r[2],r[3]);tw=Math.max(tw,m.measureText(r[0]).width)}});
  lab.forEach(r=>{m.font=f(12,r[3]);tw=Math.max(tw,LW+CW+m.measureText(r[0]).width)});
  const W=Math.max(420,Math.ceil(x+tw+20));
  cv.width=W*S;cv.height=H*S;cv.style.aspectRatio=`${W}/${H}`;
  const c=cv.getContext('2d');c.scale(S,S);c.fillStyle='#fff';c.fillRect(0,0,W,H);
  if(logo)c.drawImage(logo,12,(H-lh)/2,lw,lh);
  c.strokeStyle='#222';c.lineWidth=1;c.beginPath();c.moveTo(lx,12);c.lineTo(lx,H-12);c.stroke();
  c.fillStyle='#111';rows.forEach(r=>{if(r[0]){c.font=f(r[2],r[3]);c.fillText(r[0],x,r[1])}});
  lab.forEach(([val,label,y,w])=>{c.font=f(12,w);
    if(label==='공장'){c.textAlign='left';c.fillText('공',x,y);c.textAlign='right';c.fillText('장',x+LW,y);c.textAlign='left'}
    else c.fillText(label,x,y);
    c.fillText(' : '+val,x+LW,y)});
}
function signRedraw(){const cv=$('signCanvas');if(!cv)return;drawSignCard(cv,signData())}
function signFileName(){const n=($('signName')?.value||'').trim().replace(/[\\/:*?"<>|\s]+/g,'');return `서명_${n||'카드'}.png`}
function signMsg(t){if($('signMsg'))$('signMsg').textContent=t||''}
function signFillEmployees(){
  const sel=$('signEmp');if(!sel)return;const keep=sel.value;
  const list=employees.filter(e=>!isTerminated(e)).filter(inCompany).sort((a,b)=>String(a.name).localeCompare(String(b.name),'ko'));
  sel.innerHTML='<option value="">— 직접 입력 —</option>'+list.map(e=>`<option value="${esc(e.id)}">${esc(e.name)}${e.department?' · '+esc(deptLabel(e)||e.department):''}</option>`).join('');
  if(list.some(e=>String(e.id)===keep))sel.value=keep;
}
function bindSignView(){
  if(signBound)return;signBound=true;
  const fx=signFixed();Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>{$(id).value=fx[k]});
  ['signTeam','signTitle','signName','signMobile','signEmail'].forEach(id=>$(id).addEventListener('input',()=>{signMsg('');signRedraw()}));
  Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>$(id).addEventListener('input',()=>{if(signEditId){signRedraw();return}const o={};Object.entries(SIGN_FIXED_IDS).forEach(([kk,ii])=>o[kk]=$(ii).value.trim());try{localStorage.setItem(signFixKey(signCompanyNow()),JSON.stringify(o))}catch(e){}signRedraw()}));
  $('signResetFixed').onclick=()=>{const co=signCompanyNow();try{localStorage.removeItem(signFixKey(co))}catch(e){}Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>{$(id).value=SIGN_COMPANIES[co].fixed[k]});signRedraw()};
  $('signCompany').onchange=()=>{const fx=signFixed();Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>{$(id).value=fx[k]});$('signEmail').placeholder=SIGN_COMPANIES[signCompanyNow()].email;signMsg('');signRedraw()};
  $('signEmp').onchange=e=>{const emp=employees.find(x=>String(x.id)===e.target.value);if(emp){$('signName').value=emp.name||'';$('signMobile').value=emp.phone||''}signRedraw()};
  $('signClearBtn').onclick=()=>{signEditId=null;const fx0=signFixed();Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>{$(id).value=fx0[k]});signRenderSaved();['signTeam','signTitle','signName','signMobile','signEmail'].forEach(id=>$(id).value='');$('signEmp').value='';signMsg('');signRedraw()};
  $('signSaveBtn').onclick=()=>{
    if(!($('signName').value||'').trim()){signMsg('이름을 먼저 넣어 주세요.');$('signName').focus();return}
    const ocv=document.createElement('canvas');drawSignCard(ocv,signData(),SIGN_OUT_SCALE);ocv.toBlob(b=>{if(!b){signMsg('사진을 만들지 못했습니다.');return}
      const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=signFileName();document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);
      signMsg(`${signFileName()} 저장했습니다. 휴대폰은 '다운로드' 폴더를 보세요.`);signKeep(true)},'image/png');
  };
  $('signKeepBtn').onclick=()=>{if(!($('signName').value||'').trim()){signMsg('이름을 먼저 넣어 주세요.');$('signName').focus();return}signKeep(false)};
  $('signSavedSearch').oninput=signRenderSaved;
  $('signSavedList').onclick=async ev=>{const b=ev.target.closest('button[data-sact]');if(!b)return;const r=signSaved.find(x=>String(x.id)===b.dataset.id);if(!r)return;
    if(b.dataset.sact==='load'){signLoad(r);window.scrollTo({top:0,behavior:'smooth'});signMsg(`${r.name} 서명을 불러왔습니다. 고친 뒤 저장하면 이 서명이 바뀝니다.`)}
    else if(b.dataset.sact==='png'){const cv=document.createElement('canvas');drawSignCard(cv,{...signFixed(r.company),...signRowData(r)},SIGN_OUT_SCALE);cv.toBlob(bl=>{const u=URL.createObjectURL(bl),a=document.createElement('a');a.href=u;a.download=`서명_${String(r.name||'카드').replace(/[\\/:*?"<>|\s]+/g,'')}.png`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)},'image/png')}
    else if(b.dataset.sact==='del'){if(!confirm(`${r.name} 서명을 목록에서 지울까요?`))return;const {error}=await sb.from('erp_signatures').delete().eq('id',r.id);if(error){signMsg('지우지 못했습니다: '+error.message);return}if(signEditId===r.id)signEditId=null;signSaved=signSaved.filter(x=>x.id!==r.id);signRenderSaved()}};
  $('signCopyBtn').onclick=async()=>{
    try{const ocv=document.createElement('canvas');drawSignCard(ocv,signData(),SIGN_OUT_SCALE);const b=await new Promise(r=>ocv.toBlob(r,'image/png'));await navigator.clipboard.write([new ClipboardItem({'image/png':b})]);signMsg('복사했습니다. 메일 서명 칸에 붙여넣기(Ctrl+V) 하세요.')}
    catch(e){signMsg('이 기기에서는 복사가 안 됩니다. 사진(PNG)으로 저장해서 쓰세요.')}
  };
}
function renderSignView(){
  if(currentTab!=='서명')return;
  showErpView('signView');show($('addBtn'),false);
  bindSignView();signFillEmployees();
  Object.entries(SIGN_COMPANIES).forEach(([k,co])=>{if(signLogos[k])return;const im=new Image();im.onload=()=>{signLogos[k]=im;signRedraw();signRenderSaved()};im.src=co.logo;signLogos[k]=null});
  signRedraw();
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(signRedraw);
  signLoadSaved();
}
// v035: 만든 서명 목록 (DB erp_signatures). 표가 없으면 안내만 보여 주고 사진 저장은 그대로 됨.
const SIGN_COLS='id,team,title,name,mobile,email,updated_at';
function signFixedNow(){const o={};Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>o[k]=($(id)?.value||'').trim());return o}
function signRowData(r){const o={company:signCo(r.company),team:r.team||'',title:r.title||'',name:r.name||'',mobile:r.mobile||'',email:r.email||''};['tel','fax','office','factory'].forEach(k=>{if(r[k])o[k]=r[k]});if(o.office)o.office=o.office.replace('참샘울길','참샘물길');return o} // v037: 사람별 전화·팩스·주소가 있으면 그 값, 없으면 회사 공통
function signLoad(r){$('signCompany').value=signCo(r.company);$('signEmail').placeholder=SIGN_COMPANIES[signCo(r.company)].email;$('signTeam').value=r.team||'';$('signTitle').value=r.title||'';$('signName').value=r.name||'';$('signMobile').value=r.mobile||'';$('signEmail').value=r.email||'';$('signEmp').value='';const fx=signFixed(r.company);Object.entries(SIGN_FIXED_IDS).forEach(([k,id])=>{$(id).value=r[k]||fx[k]});signEditId=r.id;signRedraw()}
async function signLoadSaved(){
  if(!sb)return;
  let {data,error}=await sb.from('erp_signatures').select(SIGN_COLS+',tel,fax,office,factory,company').order('name');
  signHasCompany=!error;signHasAddr=!error;
  if(error){({data,error}=await sb.from('erp_signatures').select(SIGN_COLS+',tel,fax,office,factory').order('name'));signHasAddr=!error} // v041 SQL 전이면 회사 칸 없이
  if(error)({data,error}=await sb.from('erp_signatures').select(SIGN_COLS).order('name')); // v037 SQL 전이면 주소 칸 없이
  if(error){signSavedReady=false;signSaved=[]}else{signSavedReady=true;signSaved=data||[]}
  signRenderSaved();
}
function signRank(r){const t=String(r.title||'').replace(/\s+/g,''),tm=String(r.team||'').replace(/\s+/g,'');
  if(/총괄/.test(t+tm))return 0;if(/리드/.test(t))return 1;if(/필드매니저/.test(t))return 2;if(/시니어매니저/.test(t))return 3;if(/매니저/.test(t))return 4;return 5} // v063: 총괄 → 리드 → 필드 매니저 → 시니어 매니저 → 매니저
function signRankSort(a,b){return signRank(a)-signRank(b)||String(a.name).localeCompare(String(b.name),'ko')}
function signRenderSaved(){
  const box=$('signSavedList');if(!box)return;
  show($('signSavedNotice'),signSavedReady===false);
  const q=($('signSavedSearch')?.value||'').trim().toLowerCase();
  const list=signSaved.filter(r=>!q||[r.name,r.team,r.title,r.mobile,r.email,SIGN_COMPANIES[signCo(r.company)].label].some(v=>String(v||'').toLowerCase().includes(q)));
  $('signSavedCount').textContent=signSavedReady?`${signSaved.length}개`:'';
  if(!signSavedReady){box.innerHTML='';return}
  if(!list.length){box.innerHTML=`<div class="sign-empty">${signSaved.length?'찾는 서명이 없습니다.':'아직 저장한 서명이 없습니다. 위에서 만들고 저장하면 여기에 쌓입니다.'}</div>`;return}
  // v059: 회사별(가나안 → 시온)로 나누고, 안에서는 총괄 → 리드 → 필드 매니저 → 시니어 매니저 → 매니저 → 그 외 순
  const item=r=>`<div class="sign-item${signEditId===r.id?' on':''}"><canvas data-sid="${esc(r.id)}"></canvas><div class="sign-item-info"><b>${esc(r.name)} <span class="sign-co sign-co-${signCo(r.company)==='시온'?'z':'c'}">${esc(SIGN_COMPANIES[signCo(r.company)].label)}</span></b><span>${esc([r.team,r.title].filter(Boolean).join(' / ')||'-')}</span><span>${esc(r.mobile||'')}${r.email?' · '+esc(r.email):''}</span></div><div class="sign-item-btns"><button type="button" class="ghost" data-sact="load" data-id="${esc(r.id)}">불러오기</button><button type="button" class="ghost" data-sact="png" data-id="${esc(r.id)}">사진 저장</button><button type="button" class="danger-outline" data-sact="del" data-id="${esc(r.id)}">삭제</button></div></div>`;
  box.innerHTML=Object.keys(SIGN_COMPANIES).map(co=>{const g=list.filter(r=>signCo(r.company)===co).sort(signRankSort);return g.length?`<div class="sign-group-head sign-co-${co==='시온'?'z':'c'}">${esc(SIGN_COMPANIES[co].label)} <span>${g.length}명</span></div>`+g.map(item).join(''):''}).join('');
  box.querySelectorAll('canvas[data-sid]').forEach(cv=>{const r=list.find(x=>String(x.id)===cv.dataset.sid);if(r)drawSignCard(cv,{...signFixed(r.company),...signRowData(r)})});
}
async function signKeep(quiet){
  if(signSavedReady===false){if(!quiet)signMsg('저장 목록은 v035 SQL을 실행한 뒤에 쓸 수 있습니다.');return}
  const d=signData(),row={team:d.team||null,title:d.title||null,name:d.name,mobile:d.mobile||null,email:d.email||null};
  if(signHasAddr)['tel','fax','office','factory'].forEach(k=>row[k]=d[k]||null);
  if(signHasCompany)row.company=d.company;
  else if(d.company!=='가나안'){signMsg('시온산업 서명을 목록에 저장하려면 v041 SQL을 먼저 실행해 주세요. 사진 저장은 됩니다.');return}
  let id=signEditId;
  if(!id){const same=signSaved.find(r=>r.name===row.name&&String(r.mobile||'')===String(row.mobile||'')&&signCo(r.company)===d.company);if(same)id=same.id}
  const q=id?sb.from('erp_signatures').update(row).eq('id',id):sb.from('erp_signatures').insert(row);
  const {data,error}=await q.select(signHasCompany?SIGN_COLS+',tel,fax,office,factory,company':signHasAddr?SIGN_COLS+',tel,fax,office,factory':SIGN_COLS).single();
  if(error){signMsg((quiet?'사진은 저장했지만 목록에는 못 넣었습니다: ':'목록에 저장하지 못했습니다: ')+error.message);return}
  signSaved=signSaved.filter(r=>r.id!==data.id).concat(data).sort((a,b)=>String(a.name).localeCompare(String(b.name),'ko'));
  signEditId=data.id;signRenderSaved();
  if(!quiet)signMsg(`${data.name} 서명을 아래 목록에 ${id?'고쳐 ':''}저장했습니다.`);else signMsg(`${signFileName()} 저장했고, 아래 목록에도 넣었습니다.`);
}


// ----- v050/v051: 세원 락커 관리 (번호는 기존 locker_room 칸, 반납일만 새 칸. 시작일=입사일) -----
let lockerOnlyOpen=false;
function lockerReady(){return !employees.length||Object.prototype.hasOwnProperty.call(employees[0],'locker_returned_on')}
function lockerNo(e){return String(e.locker_room||'').trim()}
function lockerSortKey(e){const n=lockerNo(e);const m=n.match(/\d+/);return m?String(+m[0]).padStart(6,'0')+n:'~'+n}
function lockerPeople(){return employees.filter(e=>siteOf(e)==='세원')}
function renderLockerView(){
  if(currentTab!=='락커')return;
  showErpView('lockerView');show($('addBtn'),false);
  const ready=lockerReady();
  show($('lockerNotice'),!ready);
  if(!ready)$('lockerNotice').innerHTML='반납 체크를 쓰려면 SQL(v050)을 먼저 실행해 주세요. 지금은 락커 번호만 보고 고칠 수 있습니다.';
  if(currentCompany!=='세원'&&currentCompany!=='전체'){$('lockerCards').innerHTML='';$('lockerBody').innerHTML='<tr><td colspan="5" class="dash-empty">락커 관리는 세원만 씁니다. 회사를 세원이나 전체로 바꿔 주세요.</td></tr>';return}
  const all=lockerPeople();
  const act=all.filter(e=>!isTerminated(e)).sort((a,b)=>String(a.hire_date||'9999').localeCompare(String(b.hire_date||'9999'))||a.name.localeCompare(b.name,'ko')); // v058: 입사일순
  const gone=all.filter(e=>isTerminated(e)&&lockerNo(e)).sort((a,b)=>(!!a.locker_returned_on-!!b.locker_returned_on)||String(b.termination_date||'').localeCompare(String(a.termination_date||'')));
  const cnt={};act.forEach(e=>{const n=lockerNo(e);if(n)cnt[n]=(cnt[n]||0)+1});
  const used=act.filter(lockerNo).length,none=act.length-used,open=gone.filter(e=>!e.locker_returned_on).length,dup=Object.values(cnt).filter(n=>n>1).length;
  $('lockerCards').innerHTML=`<div class="uni-card"><b>${used}개</b><span>사용 중</span></div><div class="uni-card gy"><b>${none}명</b><span>번호 없음</span></div><div class="uni-card red"><b>${open}명</b><span>퇴사 · 반납 안 함</span></div><div class="uni-card or"><b>${dup}개</b><span>번호 겹침</span></div>`;
  const dis=ready?'':' disabled';
  const numIn=e=>`<input class="lk-no" data-lk-no="${esc(e.id)}" value="${esc(lockerNo(e))}" placeholder="번호" inputmode="numeric">${cnt[lockerNo(e)]>1&&!isTerminated(e)?' <span class="b wt">겹침</span>':''}`;
  const actRows=(lockerOnlyOpen?[]:act).map(e=>`<tr><td class="lk-name"><b>${esc(e.name)}</b></td><td>${esc(e.department||'-')}</td><td>${esc(fmtDate(e.hire_date))}</td><td>${numIn(e)}</td><td>${lockerNo(e)?'<span class="b ok">사용 중</span>':'<span class="muted">-</span>'}</td></tr>`).join('');
  const goneList=lockerOnlyOpen?gone.filter(e=>!e.locker_returned_on):gone;
  const goneRows=goneList.map(e=>{const r=e.locker_returned_on;return `<tr class="${r?'lk-done':'lk-open'}"><td class="lk-name"><b>${esc(e.name)}</b></td><td>${esc(e.department||'-')}</td><td><span class="exit-date-inline">퇴사 ${esc(fmtDate(e.termination_date))}</span></td><td>${numIn(e)}</td><td><label class="lk-ret"><input type="checkbox" data-lk-ret="${esc(e.id)}" ${r?'checked':''}${dis}> ${r?`반납 <small>${esc(r)}</small>`:'<span class="b no">반납 안 함</span>'}</label></td></tr>`}).join('');
  $('lockerBody').innerHTML=
    (lockerOnlyOpen?'':`<tr class="uni-grp"><td colspan="5">재직 중 <span>${act.length}명</span></td></tr>`+(actRows||'<tr><td colspan="5" class="dash-empty">재직자가 없습니다.</td></tr>'))+
    `<tr class="uni-grp"><td colspan="5">퇴사 · 락커 반납 확인 <span>${goneList.length}명</span></td></tr>`+(goneRows||`<tr><td colspan="5" class="dash-empty">${lockerOnlyOpen?'반납 안 한 사람이 없습니다.':'락커 번호가 있는 퇴사자가 없습니다.'}</td></tr>`);
}
async function lockerSave(id,patch){
  const {error}=await sb.from(EMP_TABLE).update(patch).eq('id',id);
  if(error){alert('저장 실패: '+error.message);renderLockerView();return}
  const e=employees.find(x=>x.id===id);if(e)Object.assign(e,patch);renderLockerView();
}
$('lockerOnlyOpen').addEventListener('change',e=>{lockerOnlyOpen=e.target.checked;renderLockerView()});
$('lockerView').addEventListener('change',e=>{const t=e.target;
  if(t.dataset.lkNo){const v=t.value.trim();const emp=employees.find(x=>x.id===t.dataset.lkNo);if(emp&&lockerNo(emp)===v)return;const patch={locker_room:v||null};lockerSave(t.dataset.lkNo,patch);return}
  if(t.dataset.lkRet){lockerSave(t.dataset.lkRet,{locker_returned_on:t.checked?localDateKey(today()):null});return}
});

// ----- v062: 기숙사 현황 (삼우 사이트 화면 그대로: 기숙사별 카드, 호실 줄, 주소 복사) -----
const DORMITORY_DETAIL_ADDRESSES={'프로방스':'충청남도 당진시 송산면 석문방조제로 410-2','송산빌':'충청남도 당진시 송산면 참샘물길 70','양지마을 101동':'충청남도 당진시 송산면 참샘물길 63-1','양지마을 103동':'충청남도 당진시 송산면 참샘물길 63-10','양지마을 202동':'충청남도 당진시 송산면 참샘물길 63-5','양지마을 203동':'충청남도 당진시 송산면 참샘물길 57','대성빌라':'충청남도 당진시 송산면 가곡리 161-13','대성빌':'충청남도 당진시 송산면 가곡리 161-13','영진빌라 A동':'충청남도 당진시 송산면 가곡리 152번지','영진빌라 B동':'충청남도 당진시 송산면 참샘물길 140-32'};
// v071: 대한전선 기숙사 = 서산 수림미소가아파트 (주소 '음암로 499,수림미소가아파트 107-601' → 수림미소가 107동 / 601호)
const SURIM_RE=/수림\s*미소\s*가?\s*(?:아파트)?\s*,?\s*(\d{2,4})\s*(?:동\s*|-)\s*(\d{2,4})\s*호?/;
function surimDorm(v){const m=String(v||'').match(SURIM_RE);return m?{dorm:`수림미소가 ${m[1]}동`,room:`${m[2]}호`}:null}
function surimDetail(d){const m=String(d||'').match(/^수림미소가 (\d+)동$/);return m?`충남 서산시 음암로 499, 수림미소가아파트 ${m[1]}동`:''}
const DORM_ORDER=['프로방스','송산빌','양지마을 101동','양지마을 103동','양지마을 202동','양지마을 203동','양지','대성빌라','영진빌라 A동','영진빌라 B동'];
function dormDetailAddress(d){return DORMITORY_DETAIL_ADDRESSES[d]||surimDetail(d)}
function dormAddressOf(e){const d=String(e.dormitory_address||'').trim();if(d)return d;const a=String(e.address||'').trim();return a&&(/프로방스|송산빌|양지(?:마을)?|대성빌(?:라)?|영진빌라/i.test(a)||SURIM_RE.test(a))?a:''}
function parseDormAddress(v){const a=String(v||'').replace(/\([^)]*\)/g,' ').replace(/\s+/g,' ').trim();if(!a)return {dorm:'주소 미입력',room:'호실 미입력'};let m;
  {const sr=surimDorm(a);if(sr)return sr}
  if((m=a.match(/^프로방스\s*(.*)$/i)))return {dorm:'프로방스',room:m[1].trim()||'호실 미입력'};
  if((m=a.match(/^송산빌\s*(.*)$/i)))return {dorm:'송산빌',room:m[1].trim()||'호실 미입력'};
  if((m=a.match(/^양지(?:마을)?\s*(.*)$/i))){const rest=m[1].trim();const b=rest.match(/^(101동|103동|202동|203동)\s*(.*)$/i);if(b)return {dorm:`양지마을 ${b[1]}`,room:(b[2]||'').trim()||'호실 미입력'};return {dorm:'양지',room:rest||'호실 미입력'}}
  if((m=a.match(/^대성빌(?:라)?\s*(.*)$/i)))return {dorm:'대성빌라',room:m[1].trim()||'호실 미입력'};
  if((m=a.match(/^영진빌라\s*([AB]동)?\s*(.*)$/i))){const w=(m[1]||'').trim();return {dorm:`영진빌라${w?' '+w:''}`,room:`${w?w+' ':''}${(m[2]||'').trim()}`.trim()||'호실 미입력'}}
  m=a.match(/^(.*?)([A-Za-z가-힣0-9-]*동\s*\d+호|\d+호)$/);if(m)return {dorm:m[1].trim()||'기타',room:m[2].trim()};
  return {dorm:a,room:'호실 미입력'}}
function isDorm(e){return !!(e.uses_dorm||dormAddressOf(e)||e.dormitory_entry_date)}
function renderDormView(){
  if(currentTab!=='기숙사')return;
  showErpView('dormView');show($('addBtn'),false);
  const q=String($('dormSearch')?.value||'').trim().toLowerCase();
  const base=employees.filter(e=>!isTerminated(e)&&inCompany(e)&&isDorm(e));
  const sel=$('dormSite');const sites=[...new Set(base.map(siteOf))].sort((a,b)=>COMPANIES.indexOf(a)-COMPANIES.indexOf(b));const cur=sites.includes(sel.value)?sel.value:'전체';sel.innerHTML=['<option value="전체">전체 회사/현장</option>',...sites.map(x=>`<option value="${esc(x)}">${esc(x)}</option>`)].join('');sel.value=cur;
  const res=base.filter(e=>cur==='전체'||siteOf(e)===cur).map(e=>{const addr=dormAddressOf(e);const p=parseDormAddress(addr);return {e,addr,dorm:p.dorm,room:p.room}})
    .filter(r=>!q||[r.dorm,r.room,r.e.name,siteOf(r.e),r.addr,dormDetailAddress(r.dorm)].some(v=>String(v||'').toLowerCase().includes(q)));
  const by=new Map();res.forEach(r=>{if(!by.has(r.dorm))by.set(r.dorm,new Map());const rm=by.get(r.dorm);if(!rm.has(r.room))rm.set(r.room,[]);rm.get(r.room).push(r.e)});
  $('dormSummary').textContent=`${by.size}곳 · ${res.length}명`;
  if(!res.length){$('dormGroups').innerHTML='<div class="empty">등록된 기숙사 거주자가 없습니다.</div>';return}
  const names=[...by.keys()].sort((a,b)=>{if(a==='주소 미입력'||b==='주소 미입력')return (a==='주소 미입력')-(b==='주소 미입력');const ia=DORM_ORDER.indexOf(a),ib=DORM_ORDER.indexOf(b);if(ia>=0||ib>=0)return (ia<0?999:ia)-(ib<0?999:ib);return a.localeCompare(b,'ko',{numeric:true})});
  $('dormGroups').innerHTML=names.map((dorm,idx)=>{const rooms=by.get(dorm);const count=[...rooms.values()].reduce((n,a)=>n+a.length,0);
    const roomHtml=[...rooms.entries()].sort((a,b)=>a[0].localeCompare(b[0],'ko',{numeric:true})).map(([room,people])=>{people.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'ko'));
      return `<div class="dorm-room-row"><div class="dorm-room-name"><strong>${esc(room)}</strong>${people.length>1?`<span>${people.length}명</span>`:''}</div><div class="dorm-room-people">${people.map(p=>`<button type="button" class="dorm-person" data-dorm-emp="${esc(p.id)}"><span class="dorm-person-name">${esc(p.name)}</span><span class="dorm-person-site">${esc(siteOf(p))}</span>${p.dormitory_entry_date?`<small>입실 ${esc(p.dormitory_entry_date)}</small>`:''}</button>`).join('')}</div></div>`}).join('');
    const da=dormDetailAddress(dorm);const addrHtml=da?`<div class="dorm-address-row"><span class="dorm-address-text">${esc(da)}</span><button type="button" class="dorm-address-copy" data-copy-address="${esc(da)}" title="주소 복사">복사</button></div>`:'';
    return `<section class="dorm-card tone-${idx%6}"><div class="dorm-card-head"><div class="dorm-card-title"><strong>${esc(dorm)}</strong>${addrHtml}</div><span class="dorm-card-count">${count}명</span></div><div class="dorm-column-head"><span>호실</span><span>성명 / 회사명</span></div>${roomHtml}</section>`}).join('');
}
async function copyDormAddress(text,btn){try{if(navigator.clipboard&&window.isSecureContext)await navigator.clipboard.writeText(text);else throw 0}catch(_){const ta=document.createElement('textarea');ta.value=text;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(_e){}ta.remove()}
  if(btn){const o=btn.textContent;btn.textContent='복사됨';btn.classList.add('copied');setTimeout(()=>{btn.textContent=o;btn.classList.remove('copied')},1200)}}
$('dormGroups').addEventListener('click',e=>{const c=e.target.closest('[data-copy-address]');if(c){e.stopPropagation();copyDormAddress(c.dataset.copyAddress,c);return}const b=e.target.closest('[data-dorm-emp]');if(b)openEdit(b.dataset.dormEmp)});
$('dormSearch').addEventListener('input',renderDormView);$('dormSite').addEventListener('change',renderDormView);

// ----- v066: 서류 양식 (회사별 폴더에 양식 파일 올리기/받기, 폴더 이름 추가·고치기) -----
const FORMS_BUCKET='erp-doc-forms',FORMS_COMPANIES=['공통',...COMPANIES],FORMS_MAX=20*1024*1024;
const FORMS_EXT=['pdf','hwp','hwpx','doc','docx','xls','xlsx','ppt','pptx','jpg','jpeg','png','webp','heic','txt','zip'];
let formsCo=null,formsFolders=[],formsFiles=[],formsLoaded=false,formsUploadFolder=null,formsBusy=false;
const formsAdmin=()=>myAccount?.role==='관리자';
function formsCompanies(){return lockedSite?['공통',lockedSite]:FORMS_COMPANIES}
function formsMsg(t,bad){const el=$('formsMsg');el.textContent=t||'';el.classList.toggle('bad',!!bad);show(el,!!t)}
function formsSize(n){if(!n&&n!==0)return '';return n>=1048576?(n/1048576).toFixed(1)+'MB':Math.max(1,Math.round(n/1024))+'KB'}
function formsExt(name){const m=String(name||'').toLowerCase().match(/\.([a-z0-9]{1,6})$/);return m?m[1]:''}
function formsIcon(name){const x=formsExt(name);const k=x==='pdf'?['pdf','PDF']:/^hwpx?$/.test(x)?['hwp','HWP']:/^docx?$/.test(x)?['doc','DOC']:/^xlsx?$/.test(x)?['xls','XLS']:/^pptx?$/.test(x)?['ppt','PPT']:/^(jpe?g|png|webp|heic)$/.test(x)?['img','사진']:['etc',(x||'파일').toUpperCase().slice(0,4)];return `<span class="forms-ic forms-ic-${k[0]}">${esc(k[1])}</span>`}
function formsErr(err){const m=String(err?.message||err);return /relation|does not exist|bucket|not found|schema cache/i.test(m)?m+'\n(v066 SQL 설치가 필요할 수 있습니다)':m}
async function loadForms(){
  const [a,b]=await Promise.all([sb.from('erp_doc_folders').select('id,company,name,sort,hidden').eq('hidden',false).order('sort').order('created_at'),sb.from('erp_doc_forms').select('id,folder_id,file_name,file_path,file_size,uploaded_by_name,created_at').is('hidden_at',null).order('created_at',{ascending:false})]);
  if(a.error)throw a.error;if(b.error)throw b.error;formsFolders=a.data||[];formsFiles=b.data||[];formsLoaded=true}
async function renderFormsView(force){
  if(currentTab!=='서식')return;
  showErpView('formsView');show($('addBtn'),false);
  const cos=formsCompanies();if(!cos.includes(formsCo))formsCo=cos.includes(currentCompany)?currentCompany:(lockedSite||'공통');
  if(!formsLoaded||force){$('formsList').innerHTML='<div class="empty">불러오는 중…</div>';try{await loadForms();formsMsg('')}catch(err){$('formsList').innerHTML='';formsMsg('서류 양식을 불러오지 못했습니다: '+formsErr(err),true);return}if(currentTab!=='서식')return}
  const folderCo=Object.fromEntries(formsFolders.map(f=>[f.id,f.company]));
  const cnt=c=>formsFiles.filter(x=>folderCo[x.folder_id]===c).length;
  $('formsCoTabs').innerHTML=cos.map(c=>`<button type="button" data-forms-co="${esc(c)}" class="${c===formsCo?'on':''}">${esc(c)}<span>${cnt(c)}</span></button>`).join('');
  const folders=formsFolders.filter(f=>f.company===formsCo);const admin=formsAdmin();
  $('formsList').innerHTML=folders.length?folders.map((f,i)=>{const files=formsFiles.filter(x=>x.folder_id===f.id);
    return `<section class="forms-grp${formsCo==='공통'?' common':''}" data-folder="${esc(f.id)}"><div class="forms-grp-head"><div class="forms-grp-title"><input class="forms-fname" size="${Math.max(4,[...f.name].length*2)}" value="${esc(f.name)}" data-old="${esc(f.name)}" maxlength="40" aria-label="폴더 이름 (눌러서 고치기)" title="눌러서 이름 고치기"><small>${files.length}개</small></div>
      <div class="forms-grp-btns"><button type="button" class="forms-mv" data-fmove="-1" ${i===0?'disabled':''} title="위로">▲</button><button type="button" class="forms-mv" data-fmove="1" ${i===folders.length-1?'disabled':''} title="아래로">▼</button>${admin?'<button type="button" class="forms-fdel" title="폴더 지우기(관리자)">폴더 지우기</button>':''}<button type="button" class="forms-up">＋ 파일 올리기</button></div></div>
      ${files.length?files.map(x=>`<div class="forms-row" data-file="${esc(x.id)}">${formsIcon(x.file_name)}<div class="forms-fi"><b title="${esc(x.file_name)}">${esc(x.file_name)}</b><span>${esc(String(x.created_at||'').slice(0,10))}${x.uploaded_by_name?' · '+esc(x.uploaded_by_name):''}${x.file_size!=null?' · '+formsSize(x.file_size):''}</span></div><button type="button" class="forms-dl">받기</button>${admin?'<button type="button" class="forms-del">지우기</button>':''}</div>`).join(''):'<div class="forms-empty">아직 올린 파일이 없습니다. ‘파일 올리기’를 누르거나 파일을 여기로 끌어다 놓으세요.</div>'}</section>`}).join(''):'<div class="empty">폴더가 없습니다. 아래에서 폴더를 만들어 주세요.</div>';
}
async function formsUpload(files){
  const f=formsFolders.find(x=>x.id===formsUploadFolder);if(!f||!files.length)return;
  const bad=files.filter(x=>!FORMS_EXT.includes(formsExt(x.name))),big=files.filter(x=>x.size>FORMS_MAX);
  if(bad.length)return alert('올릴 수 없는 파일 종류입니다: '+bad.map(x=>x.name).join(', ')+'\n(PDF·한글·워드·엑셀·파워포인트·사진·zip만 됩니다)');
  if(big.length)return alert('20MB가 넘는 파일은 올릴 수 없습니다: '+big.map(x=>x.name).join(', '));
  formsBusy=true;let ok=0;
  try{for(const file of files){formsMsg(`올리는 중… ${file.name} (${ok+1}/${files.length})`);
    const path=`${f.id}/${Date.now()}-${crypto.randomUUID()}.${formsExt(file.name)}`;
    const {error}=await sb.storage.from(FORMS_BUCKET).upload(path,file,{upsert:false,contentType:file.type||'application/octet-stream'});if(error)throw error;
    const {error:e2}=await sb.from('erp_doc_forms').insert({folder_id:f.id,file_name:file.name,file_path:path,file_size:file.size,content_type:file.type||null,uploaded_by_name:myAccount?.name||null});if(e2)throw e2;ok++}
    await loadForms();formsMsg(`${f.company} · ${f.name}에 ${ok}개 올렸습니다.`)}
  catch(err){formsMsg(`${ok?ok+'개는 올렸지만 ':''}파일을 올리지 못했습니다: `+formsErr(err),true);try{await loadForms()}catch(_){}}
  finally{formsBusy=false;renderFormsView()}}
async function formsDownload(id){const x=formsFiles.find(r=>r.id===id);if(!x)return; // v069: 파일을 직접 받아 원래 이름(한글)으로 저장
  formsMsg(`받는 중… ${x.file_name}`);
  const {data,error}=await sb.storage.from(FORMS_BUCKET).download(x.file_path);if(error||!data){formsMsg('');return alert('파일을 받지 못했습니다: '+formsErr(error||'빈 파일'))}
  const url=URL.createObjectURL(data);const a=document.createElement('a');a.href=url;a.download=x.file_name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);formsMsg('')}
async function formsRename(inp){const id=inp.closest('[data-folder]').dataset.folder,name=inp.value.trim(),old=inp.dataset.old;if(name===old)return;
  if(!name){inp.value=old;return}
  const {error}=await sb.from('erp_doc_folders').update({name}).eq('id',id);if(error){inp.value=old;return alert('이름을 바꾸지 못했습니다: '+formsErr(error))}
  const f=formsFolders.find(x=>x.id===id);if(f)f.name=name;inp.dataset.old=name;formsMsg(`폴더 이름을 ‘${name}’(으)로 바꿨습니다.`)}
async function formsMove(id,dir){const list=formsFolders.filter(f=>f.company===formsCo);const i=list.findIndex(f=>f.id===id),j=i+dir;if(i<0||j<0||j>=list.length)return;
  [list[i],list[j]]=[list[j],list[i]];
  try{for(let k=0;k<list.length;k++){if(list[k].sort!==k+1){const {error}=await sb.from('erp_doc_folders').update({sort:k+1}).eq('id',list[k].id);if(error)throw error;list[k].sort=k+1}}}catch(err){alert('순서를 바꾸지 못했습니다: '+formsErr(err))}
  formsFolders.sort((a,b)=>a.sort-b.sort);renderFormsView()}
async function formsHideFolder(id){const f=formsFolders.find(x=>x.id===id);if(!f)return;const n=formsFiles.filter(x=>x.folder_id===id).length;
  if(!confirm(`‘${f.name}’ 폴더를 지울까요?${n?`\n안에 있는 파일 ${n}개도 같이 안 보이게 됩니다.`:''}\n(기록은 남아 있어서 나중에 되살릴 수 있습니다)`))return;
  const {error}=await sb.from('erp_doc_folders').update({hidden:true}).eq('id',id);if(error)return alert('폴더를 지우지 못했습니다: '+formsErr(error));
  formsFolders=formsFolders.filter(x=>x.id!==id);formsMsg(`‘${f.name}’ 폴더를 지웠습니다.`);renderFormsView()}
async function formsHideFile(id){const x=formsFiles.find(r=>r.id===id);if(!x)return;if(!confirm(`‘${x.file_name}’ 파일을 지울까요?\n(기록은 남아 있어서 나중에 되살릴 수 있습니다)`))return;
  const {error}=await sb.from('erp_doc_forms').update({hidden_at:new Date().toISOString()}).eq('id',id);if(error)return alert('파일을 지우지 못했습니다: '+formsErr(error));
  formsFiles=formsFiles.filter(r=>r.id!==id);formsMsg(`‘${x.file_name}’ 파일을 지웠습니다.`);renderFormsView()}
$('formsCoTabs').addEventListener('click',e=>{const b=e.target.closest('[data-forms-co]');if(!b)return;formsCo=b.dataset.formsCo;formsMsg('');renderFormsView()});
$('formsList').addEventListener('click',e=>{const g=e.target.closest('[data-folder]');if(!g)return;const id=g.dataset.folder;
  if(e.target.closest('.forms-up')){if(formsBusy)return;formsUploadFolder=id;$('formsFile').value='';$('formsFile').click();return}
  if(e.target.closest('.forms-mv')){formsMove(id,+e.target.closest('.forms-mv').dataset.fmove);return}
  if(e.target.closest('.forms-fdel')){formsHideFolder(id);return}
  const r=e.target.closest('[data-file]');if(!r)return;
  if(e.target.closest('.forms-dl'))formsDownload(r.dataset.file);else if(e.target.closest('.forms-del'))formsHideFile(r.dataset.file)});
$('formsList').addEventListener('change',e=>{if(e.target.classList.contains('forms-fname'))formsRename(e.target)});
$('formsList').addEventListener('keydown',e=>{if(e.target.classList.contains('forms-fname')&&e.key==='Enter'){e.preventDefault();e.target.blur()}});
$('formsFile').addEventListener('change',e=>formsUpload([...e.target.files]));
// v069: 파일을 폴더 칸에 끌어다 놓아서 올리기
{let dragG=null;const hasFiles=e=>[...(e.dataTransfer?.types||[])].includes('Files');
  const mark=g=>{if(dragG&&dragG!==g)dragG.classList.remove('drop-on');dragG=g;g?.classList.add('drop-on')};
  $('formsList').addEventListener('dragover',e=>{if(!hasFiles(e))return;const g=e.target.closest('[data-folder]');if(!g)return;e.preventDefault();e.dataTransfer.dropEffect='copy';mark(g)});
  $('formsList').addEventListener('dragleave',e=>{const g=e.target.closest('[data-folder]');if(g&&!g.contains(e.relatedTarget))mark(null)});
  $('formsList').addEventListener('drop',e=>{const g=e.target.closest('[data-folder]');mark(null);if(!g||!hasFiles(e))return;e.preventDefault();if(formsBusy)return alert('지금 다른 파일을 올리는 중입니다. 끝난 뒤 다시 놓아 주세요.');formsUploadFolder=g.dataset.folder;formsUpload([...e.dataTransfer.files])});
  // 폴더 칸 밖에 놓았을 때 브라우저가 파일을 열어버리지 않게
  ['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(currentTab==='서식'&&hasFiles(e)&&!e.target.closest?.('[data-folder]')){e.preventDefault();if(t==='drop')formsMsg('파일은 폴더 칸 위에 놓아 주세요.',true)}}));}
$('formsAddFolder').addEventListener('submit',async e=>{e.preventDefault();const inp=$('formsNewFolder'),name=inp.value.trim();if(!name)return inp.focus();
  if(formsFolders.some(f=>f.company===formsCo&&f.name===name))return alert(`${formsCo}에 ‘${name}’ 폴더가 이미 있습니다.`);
  const sort=Math.max(0,...formsFolders.filter(f=>f.company===formsCo).map(f=>f.sort||0))+1;
  const {data,error}=await sb.from('erp_doc_folders').insert({company:formsCo,name,sort}).select('id,company,name,sort,hidden').single();if(error)return alert('폴더를 만들지 못했습니다: '+formsErr(error));
  formsFolders.push(data);inp.value='';formsMsg(`${formsCo}에 ‘${name}’ 폴더를 만들었습니다.`);renderFormsView()});


// v078·v080: 공유달력 인쇄 (인쇄 버튼 또는 Ctrl+P). 칸 높이를 주 수에 맞춰 고정하고, 칸에 안 들어가는 일정은 '+N건'으로 줄여 A4 가로 한 장에 맞춤
function calendarPrintCleanup(){
  document.body.classList.remove('print-cal');
  document.querySelectorAll('#calendarGrid .pc-hide').forEach(el=>el.classList.remove('pc-hide'));
  document.querySelectorAll('#calendarGrid .pc-more').forEach(el=>el.remove());
}
function calendarPrintPrepare(){
  if(currentTab!=='달력')return;
  calendarPrintCleanup();
  const type=calendarTypeFilter&&calendarTypeFilter!=='전체'?` · ${calendarTypeFilter}만`:'';
  $('calendarPrintHead').innerHTML=`<span>${esc(formatMonthTitle(calendarMonth))} 공유달력 · ${esc(companyLabel())}${esc(type)}</span><small>인쇄 ${esc(localDateKey(new Date()))}</small>`;
  const grid=$('calendarGrid');
  const weeks=Math.max(4,Math.ceil(grid.children.length/7));
  // 인쇄 가능 높이(A4 가로 210mm - 여백 12mm)에서 제목·색 설명·요일 줄과 여유분을 뺀 높이를 주 수로 나눔
  const rowMm=Math.floor((198-7-5.5-4.5-8)/weeks*10)/10;
  grid.style.setProperty('--pc-row',rowMm+'mm');
  const CHIP=3.4; // 일정 한 줄 높이(mm, 칸 사이 간격 포함)
  grid.querySelectorAll('.calendar-day').forEach(day=>{
    const box=day.querySelector('.calendar-day-events');if(!box)return;
    const items=[...box.children];
    const used=1.2+3.6+(day.querySelector('.calendar-holiday-name')?2.6:0);
    const fit=Math.max(1,Math.floor((rowMm-used)/CHIP));
    if(items.length<=fit)return;
    const keep=fit-1;
    items.slice(keep).forEach(el=>el.classList.add('pc-hide'));
    const more=document.createElement('div');more.className='pc-more';more.textContent=`+${items.length-keep}건 더`;
    box.appendChild(more);
  });
  document.body.classList.add('print-cal');
}
window.addEventListener('beforeprint',calendarPrintPrepare);
window.addEventListener('afterprint',calendarPrintCleanup);
$('calendarPrintBtn').onclick=()=>{calendarPrintPrepare();window.print()};
// ===== v090: 신분증 → 얼굴 사진·주민번호 (휴대폰 안에서 읽기, 무료) =====
const IDR_LIB=Object.assign({tess:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',mp:'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',mpWasm:'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',faceModel:new URL('erp-face.tflite',location.href).href,tessOpt:{}},window.IDR_LIB_OVERRIDE||{});
let idrTessP=null,idrFaceP=null;
function idrLoadScript(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=()=>rej(new Error('불러오기 실패'));document.head.appendChild(s)})}
function idrTess(){if(!idrTessP)idrTessP=(async()=>{if(!window.Tesseract)await idrLoadScript(IDR_LIB.tess);const w=await Tesseract.createWorker('eng',1,IDR_LIB.tessOpt);await w.setParameters({tessedit_char_whitelist:'0123456789-',tessedit_pageseg_mode:'11'});return w})().catch(e=>{idrTessP=null;throw e});return idrTessP}
function idrFace(){if(!idrFaceP)idrFaceP=(async()=>{const mp=await import(IDR_LIB.mp);const fs=await mp.FilesetResolver.forVisionTasks(IDR_LIB.mpWasm);return mp.FaceDetector.createFromOptions(fs,{baseOptions:{modelAssetPath:IDR_LIB.faceModel},runningMode:'IMAGE',minDetectionConfidence:0.3})})().catch(e=>{idrFaceP=null;throw e});return idrFaceP}
function idrCanvas(src,maxW){const r=Math.min(maxW/src.width,1.6);const c=document.createElement('canvas');c.width=Math.round(src.width*r);c.height=Math.round(src.height*r);c.getContext('2d').drawImage(src,0,0,c.width,c.height);return c}
// 주민번호 형식 검사. 2020-10 이후 새 번호는 끝자리 검증 규칙이 없어서 형식만 보고, 검증이 맞으면 더 믿음
function rrnCheck(d){if(!/^\d{13}$/.test(d))return {ok:false};const mm=+d.slice(2,4),dd=+d.slice(4,6),g=+d[6];
  if(mm<1||mm>12||dd<1||dd>31||g<1||g>8)return {ok:false};const w=[2,3,4,5,6,7,8,9,2,3,4,5];let s=0;for(let i=0;i<12;i++)s+=d[i]*w[i];
  const k=(11-s%11)%10,kf=(13-s%11)%10;return {ok:true,sum:k===+d[12]||([5,6,7,8].includes(g)&&kf===+d[12])}}
function rrnFind(text){const t=String(text||'').replace(/[Oo]/g,'0').replace(/[Il|]/g,'1');const out=[];
  const re=/(\d[\d ]{5,7}?)\s*[-–—~]\s*(\d[\d ]{6,8})/g;let m;
  while((m=re.exec(t))){const a=m[1].replace(/\s/g,''),b=m[2].replace(/\s/g,'');if(a.length>=6&&b.length>=7){const d=a.slice(-6)+b.slice(0,7);const c=rrnCheck(d);if(c.ok)out.push({d,sum:c.sum})}}
  for(const line of t.split('\n')){const x=line.replace(/[^\d]/g,'');for(let i=0;i+13<=x.length;i++){const d=x.slice(i,i+13);const c=rrnCheck(d);if(c.ok&&c.sum)out.push({d,sum:true,weak:true})}}
  return out}
function idrPrep(src,mode){const c=idrCanvas(src,mode==='big'?2200:1500);const g=c.getContext('2d');const im=g.getImageData(0,0,c.width,c.height),p=im.data;
  const v=new Float32Array(p.length/4);const h=new Array(256).fill(0);for(let i=0,j=0;i<p.length;i+=4,j++){const y=.299*p[i]+.587*p[i+1]+.114*p[i+2];v[j]=y;h[y|0]++}
  let lo=0,hi=255,acc=0;const n=v.length;for(let i=0;i<256;i++){acc+=h[i];if(acc<=n*.02)lo=i;if(acc>=n*.98){hi=i;break}}
  const k=255/Math.max(30,hi-lo);for(let j=0,i=0;j<v.length;j++,i+=4){let y=(v[j]-lo)*k;if(mode==='bw')y=y<120?0:255;y=Math.max(0,Math.min(255,y));p[i]=p[i+1]=p[i+2]=y}
  g.putImageData(im,0,0);return c}
// 세 가지로 다듬어 읽고, 검증까지 맞는 번호가 나오면 멈춤. 결과는 가능성 높은 순
async function readIdNumber(bmp,onStep){const w=await idrTess();const seen=new Map();let step=0;
  for(const mode of ['gray','bw','big']){onStep&&onStep(++step);const {data}=await w.recognize(idrPrep(bmp,mode));
    for(const r of rrnFind(data.text)){const o=seen.get(r.d)||{d:r.d,sum:r.sum,n:0,weak:true};o.n++;o.weak=o.weak&&!!r.weak;seen.set(r.d,o)}
    if([...seen.values()].some(x=>x.sum&&!x.weak))break}
  return [...seen.values()].sort((a,b)=>(a.weak-b.weak)||(b.sum-a.sum)||(b.n-a.n))}
// 얼굴 찾기 → 증명사진 비율(3:4) 상자. 못 찾으면 신분증 사진 자리(왼쪽)로 짐작
function idrFaceIn(det,bmp,sx,sy,sw,sh){const c=document.createElement('canvas');const r=Math.min(1,640/Math.max(sw,sh));c.width=Math.round(sw*r);c.height=Math.round(sh*r);c.getContext('2d').drawImage(bmp,sx,sy,sw,sh,0,0,c.width,c.height);
  const f=(det.detect(c).detections||[]).filter(d=>(d.categories?.[0]?.score??1)>=0.45).map(d=>d.boundingBox).sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  return f?{x:sx+f.originX/r,y:sy+f.originY/r,w:f.width/r,h:f.height/r}:null}
async function findIdFace(bmp){let box=null;try{const det=await idrFace();const W=bmp.width,H=bmp.height;
    box=idrFaceIn(det,bmp,0,0,W,H); // 전체에서 못 찾으면(멀리서 찍은 사진) 조각내서 다시 찾기
    for(const f of [0.6,0.4])if(!box)for(let gy=0;gy<=2&&!box;gy++)for(let gx=0;gx<=2&&!box;gx++){const sw=W*f,sh=H*f;box=idrFaceIn(det,bmp,(W-sw)*gx/2,(H-sh)*gy/2,sw,sh)}
  }catch(e){console.warn('얼굴 찾기 실패',e)}
  let W,H,cx,cy;if(box){W=box.w*1.8;H=W*4/3;cx=box.x+box.w/2;cy=box.y+box.h*0.58}
  else{W=bmp.width*0.25;H=W*4/3;cx=bmp.width*0.19;cy=bmp.height*0.5}
  W=Math.min(W,bmp.width,bmp.height*3/4);H=W*4/3;
  const x=Math.max(0,Math.min(bmp.width-W,cx-W/2)),y=Math.max(0,Math.min(bmp.height-H,cy-H/2));return {x,y,w:W,h:H,found:!!box}}
function cropFace(bmp,b,outW=360){const c=document.createElement('canvas');c.width=outW;c.height=Math.round(outW*4/3);c.getContext('2d').drawImage(bmp,b.x,b.y,b.w,b.h,0,0,c.width,c.height);return c}
// 화면: 직원 상세의 신분증 사진을 고르면 창을 띄워 확인 → '넣기'로 사진·주민번호 칸 채움 (저장은 직원 창 '저장')
let idr=null; // {bmp,box,token,nums}
function idrMaskRn(v){const f=fmtResident(v);return /^\d{6}-\d{7}$/.test(f)?f.slice(0,8)+'******':(f||'-')}
function idrStatus(t){$('idrStatus').textContent=t||''}
function idrRnInfo(){const v=fmtResident($('idrRn').value),d=digitsOf(v),el=$('idrRnInfo');$('idrRnMask').textContent=idrMaskRn(v);
  const cur=fmtResident($('residentNo').value);let t='',cls='';
  if(!d){t='번호를 못 읽었어요. 신분증을 보면서 직접 입력하세요.';cls='warn'}
  else if(d.length!==13||!rrnCheck(d).ok){t='13자리 주민번호 형식이 아니에요. 확인해 주세요.';cls='bad'}
  else{const g=genderFromResident(v),ri=residentInfo(v);const by=(({1:1900,2:1900,5:1900,6:1900,3:2000,4:2000,7:2000,8:2000})[d[6]]||1900)+ +d.slice(0,2);t=`✓ 13자리 · ${g||''} · ${by}년생${ri.foreign?' · 외국인':''}`;cls='ok'}
  if(d&&cur&&digitsOf(cur)!==d){t+=` / 지금 칸에 있는 번호(${idrMaskRn(cur)})와 달라요.`;cls=cls==='ok'?'warn':cls}
  else if(d&&cur&&digitsOf(cur)===d){t+=' / 지금 칸과 같아요.'}
  el.textContent=t;el.className='idr-note '+cls}
function idrSetRn(v,auto){$('idrRn').value=v?fmtResident(v):'';idrRnInfo();const d=digitsOf($('idrRn').value),cur=digitsOf($('residentNo').value);
  if(auto)$('idrUseRn').checked=d.length===13&&rrnCheck(d).ok&&(!cur||cur===d?!cur:false)}
function idrDrawFace(){if(!idr||!idr.box)return;const c=$('idrFace'),b=idr.box;c.getContext('2d').drawImage(idr.bmp,b.x,b.y,b.w,b.h,0,0,c.width,c.height)}
function idrPlaceBox(){if(!idr||!idr.box)return;const img=$('idrImg'),bx=$('idrBox');const s=img.clientWidth/idr.bmp.width;const ox=img.offsetLeft,oy=img.offsetTop;
  const sy=img.clientHeight/idr.bmp.height;const k=Math.min(s,sy);const dx=ox+(img.clientWidth-idr.bmp.width*k)/2,dy=oy+(img.clientHeight-idr.bmp.height*k)/2;idr.k=k;idr.dx=dx;idr.dy=dy;
  Object.assign(bx.style,{left:dx+idr.box.x*k+'px',top:dy+idr.box.y*k+'px',width:idr.box.w*k+'px',height:idr.box.h*k+'px'});show(bx,true);idrDrawFace()}
function idrClampBox(b){const W=idr.bmp.width,H=idr.bmp.height;b.w=Math.max(30,Math.min(b.w,W,H*3/4));b.h=b.w*4/3;b.x=Math.max(0,Math.min(W-b.w,b.x));b.y=Math.max(0,Math.min(H-b.h,b.y));return b}
function idrDrag(e,mode){if(!idr||!idr.box)return;e.preventDefault();e.stopPropagation();const st={x:e.clientX,y:e.clientY,b:{...idr.box}};
  const mv=ev=>{const dx=(ev.clientX-st.x)/idr.k,dy=(ev.clientY-st.y)/idr.k;const b={...st.b};if(mode==='move'){b.x+=dx;b.y+=dy}else{b.w=st.b.w+Math.max(dx,dy*3/4)}idr.box=idrClampBox(b);idrPlaceBox()};
  const up=()=>{window.removeEventListener('pointermove',mv);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up)};
  window.addEventListener('pointermove',mv);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up)}
async function openIdRead(src){if(!src)return;const token={};idr={token,bmp:null,box:null};
  $('idrRn').value='';show($('idrRn'),false);$('idrRnShow').textContent='보기·고치기';$('idrRnMask').textContent='-';$('idrRnInfo').textContent='';$('idrRnAlt').innerHTML='';
  $('idrUsePhoto').checked=true;$('idrUseRn').checked=false;show($('idrBox'),false);$('idrFace').getContext('2d').clearRect(0,0,240,320);
  $('idrPhotoNote').textContent=($('photoFile').files[0]||$('photoCameraFile').files[0]||currentEmployee?.photo_url)?'지금 직원 사진 대신 이 사진이 들어갑니다.':'';
  $('idrApply').disabled=true;idrStatus('신분증 사진 여는 중...');show($('idrModal'),true);
  try{const blob=src instanceof Blob?src:await (await fetch(src)).blob();const bmp=await createImageBitmap(blob,{imageOrientation:'from-image'});if(idr.token!==token)return;idr.bmp=bmp;
    const img=$('idrImg');img.src=URL.createObjectURL(blob);await img.decode().catch(()=>{});
    idrStatus('얼굴 찾는 중... (처음 한 번은 프로그램을 받느라 조금 걸려요)');const box=await findIdFace(bmp);if(idr.token!==token)return;idr.box=idrClampBox(box);idrPlaceBox();$('idrApply').disabled=false;
    $('idrPhotoNote').textContent=(box.found?'':'얼굴을 자동으로 못 찾아 왼쪽 사진 자리로 짐작했어요. 네모를 맞춰 주세요. ')+$('idrPhotoNote').textContent;
    idrStatus('주민번호 읽는 중... (처음 한 번은 30초쯤 걸릴 수 있어요)');
    const nums=await readIdNumber(bmp,n=>idr.token===token&&idrStatus(`주민번호 읽는 중... (${n}/3)`));if(idr.token!==token)return;idr.nums=nums;
    idrSetRn(nums[0]?.d||'',true);if(!nums.length){show($('idrRn'),true);$('idrRnShow').textContent='가리기'}
    $('idrRnAlt').innerHTML=nums.length>1?'<span class="idr-note">다른 후보:</span>'+nums.slice(1,4).map(x=>`<button type="button" data-idr-alt="${esc(x.d)}">${esc(idrMaskRn(x.d))}</button>`).join(''):'';
    idrStatus(nums.length?'읽은 번호가 신분증과 같은지 꼭 확인해 주세요. (보기·고치기)':'')}
  catch(err){if(idr.token!==token)return;console.warn('신분증 읽기 실패',err);$('idrApply').disabled=!idr.box;
    if(!idr.box&&idr.bmp){idr.box=idrClampBox({x:idr.bmp.width*.06,y:idr.bmp.height*.2,w:idr.bmp.width*.25,h:0});idrPlaceBox();$('idrApply').disabled=false}
    show($('idrRn'),true);$('idrRnShow').textContent='가리기';idrRnInfo();idrStatus('자동 읽기를 못 했어요 ('+(err.message||err)+'). 네모를 맞추고 번호는 직접 입력해 주세요.')}}
function closeIdRead(){if(idr)idr.token=null;idr=null;show($('idrModal'),false);$('idrImg').removeAttribute('src')}
async function applyIdRead(){if(!idr||!idr.bmp)return;const usePhoto=$('idrUsePhoto').checked,useRn=$('idrUseRn').checked;
  if(useRn){const d=digitsOf($('idrRn').value);if(d.length!==13)return alert('주민번호 13자리를 확인해 주세요.');
    const cur=digitsOf($('residentNo').value);if(cur&&cur!==d&&!confirm(`주민번호 칸에 이미 다른 번호(${idrMaskRn(cur)})가 있어요. 읽은 번호(${idrMaskRn(d)})로 바꿀까요?`))return;
    $('residentNo').value=fmtResident(d);const g=genderFromResident(d);if(g&&!$('gender').value)$('gender').value=g}
  if(usePhoto&&idr.box){const c=cropFace(idr.bmp,idr.box,480);const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));
    if(blob){const f=new File([blob],`face-${Date.now()}.jpg`,{type:'image/jpeg'});const dt=new DataTransfer();dt.items.add(f);$('photoFile').files=dt.files;$('photoCameraFile').value='';$('photoPreview').innerHTML=`<img src="${URL.createObjectURL(blob)}">`}}
  closeIdRead();if(usePhoto||useRn)idrToast(`${[usePhoto&&'사진',useRn&&'주민번호'].filter(Boolean).join('·')} 넣기 완료. '저장'을 눌러야 저장됩니다.`)}
function idrToast(t){let el=$('idrToast');if(!el){el=document.createElement('div');el.id='idrToast';el.style.cssText='position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#111827;color:#fff;padding:10px 16px;border-radius:10px;z-index:70;font-size:14px;max-width:92vw';document.body.appendChild(el)}el.textContent=t;show(el,true);clearTimeout(el._t);el._t=setTimeout(()=>show(el,false),3500)}
function idrCurrentSource(){const f=$('idDocCameraFile').files[0]||$('idDocFile').files[0];if(f)return f;const e=currentEmployee;if(!e)return null;
  if(e.id_document_url)return e.id_document_url;return null}
async function idrSourceAsync(){const s=idrCurrentSource();if(s)return s;const e=currentEmployee;if(e?.id_doc_path){const {data,error}=await sb.storage.from(PRIVATE_BUCKET).createSignedUrl(e.id_doc_path,600);if(!error)return data.signedUrl}return null}
function idrRefreshBtn(){show($('idReadBtn'),!!(idrCurrentSource()||currentEmployee?.id_doc_path))}
['idDocFile','idDocCameraFile'].forEach(id=>$(id).addEventListener('change',e=>{const f=e.target.files[0];idrRefreshBtn();if(f&&/^image\//.test(f.type||'image/'))openIdRead(f)}));
$('idReadBtn').onclick=async()=>{const s=await idrSourceAsync();if(!s)return alert('신분증 사진이 없습니다. 먼저 신분증 사진을 고르거나 찍어 주세요.');openIdRead(s)};
$('idrClose').onclick=$('idrCancel').onclick=closeIdRead;$('idrApply').onclick=applyIdRead;
$('idrRnShow').onclick=()=>{const on=$('idrRn').classList.contains('hidden');show($('idrRn'),on);show($('idrRnMask'),!on);$('idrRnShow').textContent=on?'가리기':'보기·고치기';if(on)$('idrRn').focus()};
$('idrRn').oninput=()=>{idrRnInfo();const d=digitsOf($('idrRn').value);if(d.length===13&&rrnCheck(d).ok)$('idrUseRn').checked=true};
$('idrRnAlt').onclick=e=>{const b=e.target.closest('[data-idr-alt]');if(b)idrSetRn(b.dataset.idrAlt,false)};
$('idrBox').addEventListener('pointerdown',e=>idrDrag(e,e.target.id==='idrHandle'?'size':'move'));
window.addEventListener('resize',()=>{if(idr&&idr.box&&!$('idrModal').classList.contains('hidden'))idrPlaceBox()});
// v094: 면접DB (홍채민-DB 2024 + 김보경-DB 2026 합친 표 erp_interview_db) — 이름·전화번호 검색
let ivCompanies=null,ivTotal=null,ivSetupErr='',ivSeq=0;
const ivDigits=v=>String(v||'').replace(/\D/g,'');
async function ivLoadMeta(){
  if(ivTotal!==null||ivSetupErr)return;
  const {count,error}=await sb.from('erp_interview_db').select('id',{count:'exact',head:true});
  if(error){ivSetupErr=/erp_interview_db|relation|schema cache|does not exist/i.test(error.message||'')?'면접DB 표가 아직 없습니다. Supabase에서 가나안ERP_v094_1_설치.sql, 2_자료넣기.sql을 실행해 주세요.':('면접DB를 불러오지 못했습니다: '+(error.message||error));return}
  ivTotal=count||0;
  const {data}=await sb.rpc('erp_interview_companies');ivCompanies=(data||[]).map(r=>r.company).filter(Boolean);
  const sel=$('ivCompany');const cur=sel.value;sel.innerHTML='<option value="">모든 회사</option>'+ivCompanies.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');sel.value=ivCompanies.includes(cur)?cur:'';
}
async function renderInterviewView(){
  if(currentTab!=='면접')return;
  if(lockedSite){setTimeout(()=>goTab('대시보드'),0);return} // 한 회사만 보는 계정은 못 봄
  showErpView('interviewView');show($('addBtn'),false);
  await ivLoadMeta();if(currentTab!=='면접')return;
  if(ivSetupErr){$('ivSummary').textContent='';$('ivResults').innerHTML=`<div class="calendar-setup-notice">${esc(ivSetupErr)}</div>`;return}
  ivSearch();
}
const IV_COLS='id,src_file,src_sheet,src_cell,name,phone,phone_digits,age,gender,visa,company,area,channel,apply_date,interview_date,result,memo,raw,import_batch,updated_at';
let ivHasHidden=true; // v098: hidden_at (지운 기록 숨김, SQL v098)
let ivHasNames=true; // v096: created_by_name·updated_by_name 칸 (SQL v096)
function ivSrcText(r){const by=r.created_by_name;if(r.import_batch!=='v094_엑셀')return by?by:'직접 추가';if(/효복/.test(r.src_sheet||''))return '차효복';const m=String(r.src_file||'').match(/^([가-힣]{2,4})-/);return m?m[1]:`엑셀 ${r.src_sheet}`} // v102: 출처 = 사람 이름(엑셀 주인, '효복님' 시트는 차효복)
let ivEmpCache={src:null,map:null};
function ivEmpOf(ph){const d=ivDigits(ph);if(d.length<10)return null;if(ivEmpCache.src!==employees||ivEmpCache.n!==(employees||[]).length){const m=new Map();(employees||[]).forEach(e=>{const k=ivDigits(e.phone);if(k.length>=10&&(!m.has(k)||isTerminated(m.get(k))))m.set(k,e)});ivEmpCache={src:employees,n:(employees||[]).length,map:m}}return ivEmpCache.map.get(d)||null} // v102: 빠르게(전화번호 표)
// v102: 지금 직원=초록(입사), 퇴사자=빨강(퇴사). 메모 '보류'·'예정'도 대기
function ivTone(r){const emp=ivEmpOf(r.phone);if(emp)return isTerminated(emp)?'out':'in';
  const res=String(r.result||'').replace(/\s+/g,''),t=res+' '+String(r.memo||'').replace(/\s+/g,'');
  if(/부재|연락두절|연락안됨|연락안됌|연락X|연락x/.test(t))return 'gray'; /* v105: 연락두절 → 부재로 통일 */if(/취소|포기|탈락|불합격|거절/.test(t))return 'red';
  if(/퇴사/.test(res))return 'out';if(/입사|출근/.test(res)&&!/예정/.test(res))return 'in';
  if(/대기|보류|예정/.test(t))return 'blue';return ''}
function ivEditText(r){if(!r.updated_at)return '';const m=String(r.updated_at).slice(5,10).split('-');return ((r.updated_by_name||'')+' 수정'+(+m[0])+'/'+(+m[1])).trim()} // v103: '가나안 수정11/30'
let ivRows=new Map();
async function ivSearch(){
  const raw=String($('ivSearch').value||'').trim(),co=$('ivCompany').value,seq=++ivSeq;
  const q=raw.replace(/[,()%*\\"']/g,' ').trim(),d=ivDigits(raw),hasName=/[가-힣a-zA-Z]/.test(q);
  if(q&&!hasName&&d.length<3){$('ivResults').innerHTML='<div class="empty iv-hint">전화번호는 3자리 이상 넣어 주세요.</div>';return}
  $('ivResults').innerHTML='<div class="empty iv-hint">찾는 중…</div>';
  const build=cols=>{let qb=sb.from('erp_interview_db').select(cols);if(ors.length)qb=qb.or(ors.join(','));if(co)qb=qb.eq('company',co);if(ivHasHidden)qb=qb.is('hidden_at',null);return qb.order('id',{ascending:false}).limit(LIM)};
  const ors=[];if(hasName)ors.push(`name.ilike.*${q.replace(/\s+/g,'*')}*`);if(d.length>=3)ors.push(`phone_digits.like.*${d}*`);
  const LIM=q?500:3000;
  let data,error;
  for(let k=0;k<3;k++){({data,error}=await build(IV_COLS+(ivHasNames?',created_by_name,updated_by_name':'')));if(!error)break;const m=error.message||'';
    if(ivHasHidden&&/hidden_at/.test(m)){ivHasHidden=false;continue}if(ivHasNames&&/by_name/.test(m)){ivHasNames=false;continue}break}
  if(seq!==ivSeq||currentTab!=='면접')return;
  if(error){$('ivResults').innerHTML=`<div class="calendar-setup-notice">검색하지 못했습니다: ${esc(error.message||error)}</div>`;return}
  ivLast={rows:data||[],q,raw,co,LIM};ivDraw();if(ivFlashIds.size){const f=document.querySelector('.iv-sheet tr.iv-flash');if(f)f.scrollIntoView({block:'center'});setTimeout(()=>{ivFlashIds=new Set();document.querySelectorAll('.iv-sheet tr.iv-flash').forEach(t=>t.classList.remove('iv-flash'))},4000)}
}
// v099: 결과별로 골라 보기 (전체/대기/취소·탈락/연락두절)
let ivLast=null,ivToneSel='';
try{ivToneSel=localStorage.getItem('erp_iv_tone')||''}catch(e){}
const IV_TONES=[['','전체'],['in','직원(입사)'],['out','퇴사'],['blue','대기'],['red','취소·탈락'],['gray','부재']];
// v101: 머리글 눌러 엑셀처럼 거르기·정렬
const IV_FCOLS=[['company','지원 회사'],['name','이름'],['phone','전화번호'],['age','나이'],['gender','성별'],['visa','비자'],['area','사는 곳'],['channel','경로'],['apply_date','지원일'],['interview_date','면접일'],['result','결과'],['memo','메모'],['src','출처']];
let ivColF={},ivSortK=null;
function ivVal(r,k){return k==='src'?ivSrcText(r):String(r[k]??'').trim()}
function ivFActive(){return Object.keys(ivColF).length>0||!!ivSortK}
function ivPassF(r,skip){for(const k in ivColF){if(k===skip)continue;if(!ivColF[k].has(ivVal(r,k)))return false}return true}
function ivCmp(k,a,b){if(!a&&!b)return 0;if(!a)return 1;if(!b)return -1;if(k==='age'){const x=parseFloat(a),y=parseFloat(b);if(!isNaN(x)&&!isNaN(y))return x-y}return a.localeCompare(b,'ko',{numeric:true})}
function ivSortRows(rows){if(!ivSortK)return rows;const {k,dir}=ivSortK;return rows.slice().sort((a,b)=>{const va=ivVal(a,k),vb=ivVal(b,k);if(!va||!vb)return ivCmp(k,va,vb);return dir*ivCmp(k,va,vb)})}
function ivTh(k,l){const f=!!ivColF[k],so=ivSortK&&ivSortK.k===k?(ivSortK.dir>0?'▲':'▼'):'';return `<th data-iv-col="${k}" class="iv-fth${k==='memo'?' iv-memo':''}${f||so?' on':''}"><span>${l}</span><i>${so}${f?'⧩':'▾'}</i></th>`}
function ivCloseF(){const p=$('ivFilterPop');if(p)p.remove()}
function ivOpenF(th){
  ivCloseF();if(!ivLast)return;const k=th.dataset.ivCol,lbl=(IV_FCOLS.find(c=>c[0]===k)||[])[1]||k;
  const base=(ivToneSel?ivLast.rows.filter(r=>ivTone(r)===ivToneSel):ivLast.rows).filter(r=>ivPassF(r,k));
  const cnt=new Map();base.forEach(r=>{const v=ivVal(r,k);cnt.set(v,(cnt.get(v)||0)+1)});
  const vals=[...cnt.keys()].sort((a,b)=>ivCmp(k,a,b));const cur=ivColF[k];
  const pop=document.createElement('div');pop.id='ivFilterPop';pop.dataset.col=k;pop.className='iv-fpop';
  pop.innerHTML=`<b>${esc(lbl)}</b><div class="iv-fsort"><button type="button" data-s="1">가나다·작은 순 ▲</button><button type="button" data-s="-1">거꾸로 ▼</button></div><input type="search" placeholder="찾기" class="iv-fq"><label class="iv-fall"><input type="checkbox"> (모두 선택)</label><div class="iv-flist">${vals.map((v,i)=>`<label data-v="${i}"><input type="checkbox"${!cur||cur.has(v)?' checked':''}> <span>${v?esc(v):'(빈 칸)'}</span> <small>${cnt.get(v)}</small></label>`).join('')}</div><div class="iv-fbtn"><button type="button" data-a="clear">이 칸 풀기</button><button type="button" data-a="cancel">취소</button><button type="button" data-a="ok" class="primary">확인</button></div>`;
  document.body.appendChild(pop);
  const rc=th.getBoundingClientRect(),w=Math.min(280,window.innerWidth-16);pop.style.width=w+'px';pop.style.left=Math.max(8,Math.min(rc.left,window.innerWidth-w-8))+'px';pop.style.top=Math.max(8,Math.min(rc.bottom+2,window.innerHeight-pop.offsetHeight-8))+'px';
  const labs=[...pop.querySelectorAll('.iv-flist label')],all=pop.querySelector('.iv-fall input');
  const vis=()=>labs.filter(l=>l.style.display!=='none');
  const sync=()=>{const v=vis();all.checked=v.length>0&&v.every(l=>l.querySelector('input').checked)};sync();
  all.onchange=()=>vis().forEach(l=>l.querySelector('input').checked=all.checked);
  pop.querySelector('.iv-flist').onchange=sync;
  pop.querySelector('.iv-fq').oninput=e=>{const q=e.target.value.trim().toLowerCase();labs.forEach(l=>{const v=vals[+l.dataset.v].toLowerCase();const on=!q||v.includes(q);l.style.display=on?'':'none';l.querySelector('input').checked=on})};sync();
  pop.onclick=e=>{const b=e.target.closest('button');if(!b)return;
    if(b.dataset.s){ivSortK={k,dir:+b.dataset.s};ivCloseF();ivDraw();return}
    const a=b.dataset.a;if(a==='cancel'){ivCloseF();return}
    if(a==='clear'){delete ivColF[k];if(ivSortK&&ivSortK.k===k)ivSortK=null;ivCloseF();ivDraw();return}
    if(a==='ok'){const sel=new Set(labs.filter(l=>l.style.display!=='none'&&l.querySelector('input').checked).map(l=>vals[+l.dataset.v]));
      if(sel.size===vals.length)delete ivColF[k];else{const keep=cur?[...cur].filter(v=>!cnt.has(v)):[];ivColF[k]=new Set([...sel,...keep])}ivCloseF();ivDraw()}};
  setTimeout(()=>pop.querySelector('.iv-fq').focus(),0);
}
document.addEventListener('mousedown',e=>{const p=$('ivFilterPop');if(p&&!p.contains(e.target)&&!e.target.closest('[data-iv-col]'))ivCloseF()});
window.addEventListener('scroll',e=>{const p=$('ivFilterPop');if(p&&!p.contains(e.target))ivCloseF()},true);
$('ivResults').addEventListener('click',e=>{const th=e.target.closest('[data-iv-col]');if(!th)return;e.stopPropagation();const p=$('ivFilterPop');if(p&&p.dataset.col===th.dataset.ivCol)ivCloseF();else ivOpenF(th)},true);
function ivDraw(){
  if(!ivLast)return;const {q,raw,co,LIM}=ivLast,all=ivLast.rows;
  const cnt={'':all.length,in:0,out:0,blue:0,red:0,gray:0};all.forEach(r=>{const t=ivTone(r);if(t)cnt[t]++});
  if(!IV_TONES.some(t=>t[0]===ivToneSel))ivToneSel='';
  const base=ivToneSel?all.filter(r=>ivTone(r)===ivToneSel):all;const rows=ivSortRows(base.filter(r=>ivPassF(r,null)));ivRows=new Map(all.map(r=>[String(r.id),r]));
  const chips=`<span class="iv-tone-f">${IV_TONES.map(([k,l])=>`<button type="button" data-iv-tone="${k}" class="${k?'iv-'+k:'iv-all'}${ivToneSel===k?' on':''}">${l} ${cnt[k]}</button>`).join('')}</span>`;
  const phCount=new Map();all.forEach(r=>{if(r.phone_digits&&r.phone_digits.length>=10)phCount.set(r.phone_digits,(phCount.get(r.phone_digits)||0)+1)});
  $('ivSummary').innerHTML=`${chips}<span class="iv-sum-t">${esc(q?`'${raw}' 검색`:'전체')}${co?' · '+esc(co):''} · ${rows.length}건${all.length>=LIM?` (${LIM}건까지만 보여줍니다. 더 자세히 넣어 주세요)`:''} · 줄을 누르면 고칠 수 있습니다 · <b class="iv-dup-note">주황 번호</b> = 같은 번호가 여러 줄(여러 번 지원)</span>${ivFActive()?` <button type="button" class="iv-fclear" data-iv-fclear="1">머리글 거르기 풀기</button>`:''}`;
  if(!all.length){$('ivResults').innerHTML='<div class="empty iv-hint">찾는 기록이 없습니다.</div>';return}
  // v096: 엑셀처럼 표로
  const td=(v,c)=>`<td${c?` class="${c}"`:''}>${esc(v||'')}</td>`;
  $('ivResults').innerHTML=`<div class="iv-sheet-wrap"><table class="iv-sheet"><thead><tr><th class="iv-n">#</th>${IV_FCOLS.map(([k,l])=>ivTh(k,l)).join('')}</tr></thead><tbody>${rows.length?'':`<tr class="iv-none"><td colspan="14">조건에 맞는 기록이 없습니다.</td></tr>`}${rows.map((r,i)=>{
    const emp=ivEmpOf(r.phone);const dup=r.phone_digits&&phCount.get(r.phone_digits)>1;
    const tip=r.raw&&r.raw!==r.memo?` title="엑셀 원문: ${esc(r.raw)}"`:'';
    const tone=ivTone(r);const fl=ivFlashIds.has(String(r.id));return `<tr data-iv-edit="${r.id}"${tip} class="${tone?'iv-'+tone:''}${fl?' iv-flash':''}"><td class="iv-n">${i+1}</td><td class="iv-co">${esc(r.company||'')}</td><td class="iv-nm">${esc(r.name||'')}${emp?` <span class="b ${isTerminated(emp)?'gy':'ok'}">${isTerminated(emp)?'퇴사':'직원'}</span>`:''}</td><td class="iv-pc${dup?' iv-dup':''}"${dup?` title="같은 번호가 ${phCount.get(r.phone_digits)}줄 있습니다 (여러 번 지원)"`:''}>${esc(r.phone||'')}</td>${td(r.age)}${td(r.gender)}${td(r.visa)}${td(r.area)}${td(r.channel)}${td(r.apply_date)}${td(r.interview_date)}${td(r.result)}<td class="iv-memo">${esc(r.memo||'')}</td><td class="iv-srcc">${esc(ivSrcText(r))}</td></tr>`}).join('')}</tbody></table></div>`;
}
// v095: 고치기·추가
let ivEditId=null;
const IV_FIELDS=[['ivfName','name'],['ivfPhone','phone'],['ivfCompany','company'],['ivfAge','age'],['ivfGender','gender'],['ivfVisa','visa'],['ivfArea','area'],['ivfChannel','channel'],['ivfResult','result'],['ivfApply','apply_date'],['ivfInterview','interview_date'],['ivfMemo','memo']];
function ivFmtPhone(v){const d=ivDigits(v);if(d.length===11)return `${d.slice(0,3)}-${d.slice(3,7)}-${d.slice(7)}`;if(d.length===10)return `${d.slice(0,3)}-${d.slice(3,6)}-${d.slice(6)}`;return String(v||'').trim()}
function ivOpen(r){
  ivEditId=r?r.id:null;$('ivModalTitle').textContent=r?'면접 기록 고치기':'면접 기록 새로 추가';$('ivfMsg').textContent='';
  IV_FIELDS.forEach(([id,f])=>{$(id).value=r?(r[f]||''):''});
  if(!r){const q=String($('ivSearch').value||'').trim();if(/[가-힣a-zA-Z]/.test(q))$('ivfName').value=q;else if(ivDigits(q).length>=10)$('ivfPhone').value=ivFmtPhone(q);$('ivfCompany').value=$('ivCompany').value||'';$('ivfApply').value=ymdLocal(today())}
  $('ivfSrc').value=r?((r.import_batch==='v094_엑셀'?`${ivSrcText(r)} (엑셀 ${r.src_sheet} ${r.src_cell})`:(r.created_by_name||'직접 추가'))+(r.updated_at?' / '+ivEditText(r):'')):((myAccount&&myAccount.name)||'로그인한 사람');
  const showRaw=!!(r&&r.raw);show($('ivfRawBox'),showRaw);$('ivfRaw').textContent=showRaw?r.raw:'';
  $('ivCoList').innerHTML=(ivCompanies||[]).map(c=>`<option value="${esc(c)}">`).join('');
  show($('ivDel'),!!r&&myAccount?.role==='관리자'&&ivHasHidden);
  $('ivfPaste').value='';$('ivfPasteInfo').innerHTML='';ivPasteRows=[];show($('ivfPasteBox'),!r); // v117
  show($('ivModal'),true);setTimeout(()=>$(r?'ivfName':'ivfPaste').focus(),30);
}
// v117: 붙여넣기 자동 입력 — '*세원*' 줄은 회사, '홍길동 35세/남 010-0000-0000 (지원 분야)' 줄은 한 사람
let ivPasteRows=[],ivFlashIds=new Set();
function ivParsePaste(text){
  const out=[];let co='';
  String(text||'').split(/\r?\n/).forEach(line0=>{
    let line=line0.replace(/[\u200b\ufeff]/g,'').trim();if(!line)return;
    const cm=line.match(/^[*＊\[【]+\s*([^*＊\]】]+?)\s*[*＊\]】]+$/);if(cm){co=cm[1].trim();return}
    line=line.replace(/^(?:\d{1,2}[.)]|[-•·▶])\s+/,'');
    const ph=line.match(/(01[016789])[\s.\-]?(\d{3,4})[\s.\-]?(\d{4})/);
    const ag=line.match(/(\d{2})\s*(?:세|살)/)||line.match(/(?:^|\s)(\d{2})(?=\s*\/\s*[남여])/);
    if(!ph&&!ag)return; // 사람 줄이 아니면 건너뜀
    const r={company:co||null,name:null,age:null,gender:null,phone:null,memo:null};
    let rest=line;
    if(ph){r.phone=ivFmtPhone(ph[0]);rest=rest.replace(ph[0],' ')}
    if(ag){r.age=ag[1];rest=rest.replace(ag[0],' ')}
    const gm=rest.match(/(?:^|[\s\/,(])(남|여)(?:자|성)?(?=$|[\s\/,)])/);if(gm){r.gender=gm[1];rest=rest.replace(gm[0],' ')}
    const paren=[];rest=rest.replace(/[(（]([^)）]*)[)）]/g,(m,x)=>{if(x.trim())paren.push(x.trim());return ' '});
    rest=rest.replace(/[\/,·]+/g,' ').replace(/\s+/g,' ').trim();
    const nm=rest.match(/^[가-힣]{2,5}|^[A-Za-z][A-Za-z ]{1,30}[A-Za-z]/);if(nm){r.name=nm[0].trim();rest=rest.slice(nm[0].length).trim()}
    const memo=[];if(paren.length)memo.push('지원: '+paren.join(', '));if(rest)memo.push(rest);r.memo=memo.join(' / ')||null;
    out.push(r);
  });
  return out;
}
function ivPasteChanged(){
  const rows=ivParsePaste($('ivfPaste').value);ivPasteRows=rows;const info=$('ivfPasteInfo');
  if(!String($('ivfPaste').value||'').trim()){info.innerHTML='';return}
  if(!rows.length){info.innerHTML='<span class="error">사람 줄을 찾지 못했습니다. 전화번호나 나이(35세)가 있는 줄을 넣어 주세요.</span>';return}
  const have=new Set(((ivLast&&ivLast.rows)||[]).map(x=>x.phone_digits).filter(Boolean));
  if(rows.length===1){const r=rows[0];
    $('ivfName').value=r.name||'';$('ivfPhone').value=r.phone||'';if(r.company)$('ivfCompany').value=r.company;$('ivfAge').value=r.age||'';$('ivfGender').value=r.gender||'';$('ivfMemo').value=r.memo||'';
    info.innerHTML=`<span class="ok">아래 칸에 자동으로 넣었습니다. 확인하고 [저장]을 누르세요.</span>${r.phone&&have.has(ivDigits(r.phone))?' <b class="iv-dup">이 전화번호는 이미 있습니다</b>':''}`;return}
  info.innerHTML=`<b>${rows.length}명</b>을 찾았습니다. 확인하고 [${rows.length}명 모두 저장]을 누르세요.<div class="iv-paste-list"><table><thead><tr><th>회사</th><th>이름</th><th>나이</th><th>성별</th><th>전화번호</th><th>메모</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.company||'')}</td><td>${esc(r.name||'')}</td><td>${esc(r.age||'')}</td><td>${esc(r.gender||'')}</td><td${r.phone&&have.has(ivDigits(r.phone))?' class="iv-dup" title="이미 있는 번호"':''}>${esc(r.phone||'')}</td><td>${esc(r.memo||'')}</td></tr>`).join('')}</tbody></table></div><button type="button" class="primary" id="ivfPasteAll">${rows.length}명 모두 저장</button>`;
}
async function ivPasteSaveAll(){
  const rows=ivPasteRows.filter(r=>r.name);if(!rows.length){$('ivfMsg').textContent='이름이 있는 줄이 없습니다.';return}
  const apply=String($('ivfApply').value||'').trim()||ymdLocal(today());
  const arr=rows.map(r=>({name:r.name,phone:r.phone,company:r.company||(String($('ivfCompany').value||'').trim()||null),age:r.age,gender:r.gender,memo:r.memo,apply_date:apply}));
  const b=$('ivfPasteAll');if(b)b.disabled=true;$('ivfMsg').textContent='저장 중…';
  try{const res=await sb.from('erp_interview_db').insert(arr).select('id');if(res.error)throw res.error;if(!res.data||!res.data.length)throw new Error('저장 권한이 없습니다.');
    ivClose();ivTotal=null;await ivLoadMeta();$('ivSearch').value='';ivFlashIds=new Set(res.data.map(x=>String(x.id)));ivSearch();
  }catch(err){$('ivfMsg').textContent='저장하지 못했습니다: '+(err.message||err);if(b)b.disabled=false}
}
function ivClose(){show($('ivModal'),false);ivEditId=null}
async function ivSave(e){
  e.preventDefault();const obj={};IV_FIELDS.forEach(([id,f])=>{const v=String($(id).value||'').trim();obj[f]=v||null});
  if(!obj.name){$('ivfMsg').textContent='이름을 넣어 주세요.';return}
  if(obj.phone)obj.phone=ivFmtPhone(obj.phone);if(obj.age)obj.age=ivDigits(obj.age)||null;
  $('ivSave').disabled=true;$('ivfMsg').textContent='저장 중…';
  try{
    const res=ivEditId?await sb.from('erp_interview_db').update(obj).eq('id',ivEditId).select('id'):await sb.from('erp_interview_db').insert(obj).select('id');
    if(res.error)throw res.error;if(!res.data||!res.data.length)throw new Error('저장 권한이 없습니다. (v095 SQL 설치가 필요하거나 전체 회사 계정이 아닙니다)');
    const added=!ivEditId;ivClose();ivTotal=null;ivSetupErr='';await ivLoadMeta();
    $('ivSearch').value='';ivFlashIds=new Set((res.data||[]).map(x=>String(x.id)));ivSearch(); // v117: 저장하고 나면 전체 목록
  }catch(err){$('ivfMsg').textContent='저장하지 못했습니다: '+(err.message||err)}
  finally{$('ivSave').disabled=false}
}
// v098: 지우기 = 숨김 (기록은 남고, 고치기 전 보관표에도 남음. 관리자만)
async function ivDelete(){
  if(!ivEditId)return;const r=ivRows.get(String(ivEditId));
  if(!confirm(`'${r?.name||''}' 면접 기록을 지울까요?\n(목록에서만 사라지고 기록은 보관됩니다. 되살리려면 말씀해 주세요)`))return;
  $('ivDel').disabled=true;$('ivfMsg').textContent='지우는 중…';
  try{const res=await sb.from('erp_interview_db').update({hidden_at:new Date().toISOString()}).eq('id',ivEditId).select('id');
    if(res.error)throw res.error;if(!res.data||!res.data.length)throw new Error('지울 권한이 없습니다. (관리자만 지울 수 있습니다)');
    ivClose();ivTotal=null;await ivLoadMeta();ivSearch()}
  catch(err){$('ivfMsg').textContent='지우지 못했습니다: '+(/hidden|권한|permission/i.test(err.message||'')?'지울 권한이 없습니다. (관리자만, v098 SQL 필요)':(err.message||err))}
  finally{$('ivDel').disabled=false}
}
$('ivDel').onclick=ivDelete;
$('ivAdd').onclick=()=>ivOpen(null);$('ivClose').onclick=ivClose;$('ivCancel').onclick=ivClose;$('ivEditForm').onsubmit=ivSave;
$('ivfPaste').addEventListener('input',ivPasteChanged);$('ivfPasteInfo').addEventListener('click',e=>{if(e.target.closest('#ivfPasteAll'))ivPasteSaveAll()}); // v117
$('ivResults').addEventListener('click',e=>{const b=e.target.closest('[data-iv-edit]');if(b){const r=ivRows.get(b.dataset.ivEdit);if(r)ivOpen(r)}});
$('ivForm').onsubmit=e=>{e.preventDefault();ivSearch()};
{let t;$('ivSearch').oninput=()=>{clearTimeout(t);t=setTimeout(()=>{const v=String($('ivSearch').value||'').trim();if(!v||/[가-힣a-zA-Z]{2,}/.test(v)||ivDigits(v).length>=3)ivSearch()},350)}}
$('ivCompany').onchange=ivSearch;
$('ivSummary').addEventListener('click',e=>{if(e.target.closest('[data-iv-fclear]')){ivColF={};ivSortK=null;ivDraw();return}const b=e.target.closest('[data-iv-tone]');if(!b)return;ivToneSel=b.dataset.ivTone;try{localStorage.setItem('erp_iv_tone',ivToneSel)}catch(_){}ivDraw()}); // v099

// ===== v097: 삼우1·2공장 입퇴사·부서이동 공문 자동 만들기 (양식: ㈜시온산업 → ㈜ 삼우) =====
const NT_SITES=['삼우1공장','삼우2공장'];
let ntCo='',ntDoc=null;
const ntFactory=site=>String(site||'').replace(/^삼우(\d)공장$/,'삼우 $1공장');
const ntDept=d=>{d=String(d||'').trim();return d?(/부서$/.test(d)?d:d+'부서'):''};
const ntDateK=k=>{const m=String(k||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[1]}년 ${m[2]}월 ${m[3]}일`:''};
function ntSitesSeen(){return NT_SITES.filter(x=>currentCompany==='전체'?pickOk(x):currentCompany===x)}
function ntPeople(){const ss=ntSitesSeen().filter(x=>!ntCo||x===ntCo);return employees.filter(e=>ss.includes(siteOf(e)))}
function ntSend(){return $('ntSendDate').value||localDateKey(today())}
function ntManager(){return String($('ntManager').value||'').trim()||'홍채민'}
const NT_RE_REASON=n=>`당사 직원 ${n}님은 집안의 개인 사정으로 급하게 돈이 필요하여 퇴사 후 퇴직금을 정산받고 난 후 재입사를 희망합니다. 기존 근로자의 개인 사정에 의하여 귀사에 피해를 끼친 점 너그럽게 양해 부탁드립니다.`;
const NT_KIND_NAME={'퇴사':'퇴사','입사':'입사','재입사':'재입사','이동':'부서 이동','퇴사취소':'퇴사 취소','재입사사유':'재입사 사유'};
// v100: 종류별 문장 (보내주신 공문 양식 그대로). sec=2번 제목, items=(1) 문장들, extra=감사 앞 번호 문단
function ntBody(d){
  const f=ntFactory(d.site),dp=ntDept(d.dept),nm=d.name,send=ntSend();
  if(d.kind==='퇴사'){const done=d.date<send;return {title:`${f} 퇴사자에 관한 공문`,items:[`${f} ${dp?dp+' ':''}근로자 ${nm}님 ${ntDateK(d.hire)} 입사, ${ntDateK(d.date)} ${done?'퇴사함을':'퇴사예정임을'} 알려드립니다.`]}}
  if(d.kind==='입사'||d.kind==='재입사'){const re=d.kind==='재입사'||d.re,w=re?'재입사':'입사',done=d.date<send;return {title:`${f} 입사자에 관한 공문`,items:[`${f} ${dp?dp+'에 ':''}${nm}님 ${ntDateK(d.date)} ${done?w+'함을':w+'예정임을'} 알려드립니다.`]}}
  if(d.kind==='퇴사취소')return {title:`${f} 퇴사 취소에 관한 공문`,items:[`${f} ${dp?dp+' ':''}근로자 ${nm}님 ${ntDateK(d.date)} 퇴사 예정이었으나, 기존 퇴사 예정이 취소되었음을 알려드립니다.`]};
  if(d.kind==='재입사사유')return {title:`${f} ${nm}님 퇴사 후 재입사에 관한 공문`,sec:`당사 직원 ${nm}님의 재입사에 대해 다음과 같이 공문을 드립니다.`,items:[`당사 직원 근로자 ${nm}님 재입사 사유\n${d.reason||NT_RE_REASON(nm)}`],extra:[`퇴사일 ${ntDateK(d.quit)} 재입사일 ${ntDateK(d.date)}입니다.`]};
  return {title:`${f} 근로자 부서 이동에 관한 공문`,items:[`${f} ${dp?dp+' ':''}근로자 ${nm}님 ${d.reason?d.reason+' ':''}${ntDateK(d.date)} ${f} ${ntDept(d.to)}로 이동 예정임을 알려드립니다.`]};
}
function ntPaperHtml(d){const b=ntBody(d),f=ntFactory(d.site);let n=3;
  const ed=x=>`<span contenteditable="true">${esc(x).replace(/\n/g,'<br>')}</span>`;
  return `<div class="ntp-title">공 문</div>
<div class="ntp-head">경기도 평택시 평택 5로 20번길 37 광안빌딩 3F<br>TEL : 031-617-9366 FAX : 031-617-9367 담당자 : <span contenteditable="true">${esc(ntManager())}</span></div>
<div class="ntp-meta"><div>발신일자 : <span contenteditable="true">${esc(ntDateK(ntSend()))}</span></div><div>수<i></i>신 : ㈜ 삼우</div><div>제<i></i>목 : <span contenteditable="true">${esc(b.title)}</span></div></div>
<hr class="ntp-hr">
<div class="ntp-body"><p>1. 귀 사의 무궁한 발전을 기원합니다.</p><div class="ntp-grp"><p class="ntp-sec">2. ${b.sec?ed(b.sec):esc(f)}</p>${b.items.map((x,k)=>`<p class="ntp-item">(${k+1}) ${ed(x)}</p>`).join('')}</div>${(b.extra||[]).map(x=>`<p>${n++}. ${ed(x)}</p>`).join('')}<p>${n}. 평소 저희 ㈜시온산업에 대한 귀사의 관심과 도움에 대하여 진심으로 감사드립니다.</p></div>
<hr class="ntp-hr ntp-hr2"><div class="ntp-sign"><img src="nt-logo-zion.jpg?v205" alt="(주)시온산업"></div>`}
function ntOpen(d){ntDoc=d;$('ntPvName').textContent=`${d.site} ${d.name} ${d.kind==='입사'&&d.re?'재입사':NT_KIND_NAME[d.kind]||d.kind} 공문`;show($('ntReWrap'),d.kind==='입사');$('ntRe').checked=!!d.re;$('ntPaper').innerHTML=ntPaperHtml(d);show($('ntPreview'),true);$('ntPreview').scrollIntoView({behavior:'smooth',block:'start'})}
function ntRow(e,kind){const k=kind==='퇴사'?e.termination_date:e.hire_date,dd=daysUntil(k);
  const badge=dd>0?`<span class="b wt">${dd}일 뒤</span>`:dd===0?'<span class="b wt">오늘</span>':`<span class="b gy">${-dd}일 전</span>`;
  return `<div class="nt-row"><div><b>${esc(e.name)}</b> <small>${esc(siteOf(e))} · ${esc(e.department||'부서 미지정')}</small><div class="nt-sub">${kind==='퇴사'?`입사 ${esc(fmtDate(e.hire_date))} → 퇴사 <b>${esc(fmtDate(k))}</b>`:`입사 <b>${esc(fmtDate(k))}</b>`} ${badge}</div></div><div class="nt-btns"><button type="button" class="ghost" data-nt="${kind}" data-id="${esc(e.id)}">공문 보기</button>${kind==='퇴사'?`<button type="button" class="ghost nt-cancel" data-nt="퇴사취소" data-id="${esc(e.id)}">취소 공문</button>`:''}</div></div>`}
function ntSortList(a,key){const t=localDateKey(today());const up=a.filter(e=>e[key]>=t).sort((x,y)=>x[key].localeCompare(y[key])),past=a.filter(e=>e[key]<t).sort((x,y)=>y[key].localeCompare(x[key]));return [...up,...past]}
function renderNoticeView(){
  if(currentTab!=='공문')return;showErpView('noticeView');show($('addBtn'),false);
  const ss=ntSitesSeen();if(ntCo&&!ss.includes(ntCo))ntCo='';
  $('ntCo').innerHTML=(ss.length>1?[['','모두'],...ss.map(x=>[x,x])]:ss.map(x=>[x,x])).map(([v,l])=>`<button type="button" data-ntco="${esc(v)}" class="${(ntCo===v||ss.length===1)?'on':''}">${esc(l)}</button>`).join('');
  if(!$('ntSendDate').value)$('ntSendDate').value=localDateKey(today());
  if(!$('ntManager').value)$('ntManager').value=readPref('erp_nt_manager','홍채민');
  const t=localDateKey(today()),ppl=ntPeople();
  const quit=ntSortList(ppl.filter(e=>e.termination_date&&e.termination_date>=addDaysKey(t,-60)),'termination_date');
  const hire=ntSortList(ppl.filter(e=>e.hire_date&&e.hire_date>=addDaysKey(t,-30)&&(!e.termination_date||e.termination_date>=e.hire_date)),'hire_date');
  $('ntQuit').innerHTML=quit.length?quit.map(e=>ntRow(e,'퇴사')).join(''):'<div class="dash-empty">퇴사일이 들어간 사람이 없습니다. 직원 수정 창에서 퇴사일을 넣으면 여기에 나옵니다.</div>';
  $('ntHire').innerHTML=hire.length?hire.map(e=>ntRow(e,'입사')).join(''):'<div class="dash-empty">최근·예정 입사자가 없습니다.</div>';
  const act=[...ppl].sort((a,b)=>(isTerminated(a)-isTerminated(b))||a.name.localeCompare(b.name,'ko')),cur=$('ntMoveEmp').value;
  $('ntMoveEmp').innerHTML='<option value="">직원 선택</option>'+act.map(e=>`<option value="${esc(e.id)}">${esc(e.name)} (${esc(siteOf(e))}${e.department?' · '+esc(e.department):''}${isTerminated(e)?' · 퇴사':''})</option>`).join('');
  if(act.some(e=>e.id===cur))$('ntMoveEmp').value=cur;
  const depts=new Set();(typeof deptRows!=='undefined'?deptRows:[]).forEach(r=>{if(ss.includes(r.site)&&r.name)depts.add(r.name)});ppl.forEach(e=>{if(e.department)depts.add(String(e.department).trim())});
  $('ntDeptList').innerHTML=[...depts].sort((a,b)=>a.localeCompare(b,'ko')).map(d=>`<option value="${esc(d)}">`).join('');
  if(!$('ntMoveDate').value)$('ntMoveDate').value=t;ntKindSync();
}
$('ntCo').onclick=ev=>{const b=ev.target.closest('[data-ntco]');if(!b)return;ntCo=b.dataset.ntco;renderNoticeView()};
$('noticeView').addEventListener('click',ev=>{const b=ev.target.closest('[data-nt]');if(!b)return;const e=employees.find(x=>x.id===b.dataset.id);if(!e)return;
  if(b.dataset.nt==='퇴사취소')return ntOpen({kind:'퇴사취소',site:siteOf(e),name:e.name,dept:e.department,date:e.termination_date});
  ntOpen(b.dataset.nt==='퇴사'?{kind:'퇴사',site:siteOf(e),name:e.name,dept:e.department,hire:e.hire_date,date:e.termination_date}:{kind:'입사',site:siteOf(e),name:e.name,dept:e.department,date:e.hire_date,re:false})});
function ntKindSync(){const k=$('ntKind').value;document.querySelectorAll('#ntMoveForm [data-ntk]').forEach(l=>{const v=l.dataset.ntk;show(l,v==='all'||v.split(' ').includes(k))})}
function ntFillEmp(){const e=employees.find(x=>x.id===$('ntMoveEmp').value);$('ntMoveFrom').value=e?.department||'';$('ntHireDate').value=e?.hire_date||'';$('ntQuitDate').value=e?.termination_date||'';
  const t=localDateKey(today());$('ntReDate').value=e?.hire_date&&e.hire_date>=t?e.hire_date:(e?.termination_date?addDaysKey(e.termination_date,1):t);
  if(e)$('ntReReason').value=NT_RE_REASON(e.name)}
$('ntKind').onchange=ntKindSync;$('ntMoveEmp').onchange=ntFillEmp;
$('ntMoveForm').onsubmit=ev=>{ev.preventDefault();const e=employees.find(x=>x.id===$('ntMoveEmp').value);if(!e)return alert('직원을 골라 주세요.');const k=$('ntKind').value,base={kind:k,site:siteOf(e),name:e.name,dept:$('ntMoveFrom').value.trim()};
  const need=(id,msg)=>{if(!$(id).value){alert(msg);return false}return true};
  if(k==='이동'){const to=$('ntMoveTo').value.trim();if(!to)return alert('옮길 부서를 넣어 주세요.');if(!need('ntMoveDate','이동일을 넣어 주세요.'))return;return ntOpen({...base,to,date:$('ntMoveDate').value,reason:$('ntMoveReason').value.trim()})}
  if(k==='퇴사'){if(!need('ntQuitDate','퇴사일을 넣어 주세요.'))return;return ntOpen({...base,hire:$('ntHireDate').value,date:$('ntQuitDate').value})}
  if(k==='퇴사취소'){if(!need('ntQuitDate','취소할 퇴사 예정일을 넣어 주세요.'))return;return ntOpen({...base,date:$('ntQuitDate').value})}
  if(k==='재입사'){if(!need('ntReDate','재입사일을 넣어 주세요.'))return;return ntOpen({...base,date:$('ntReDate').value})}
  if(k==='재입사사유'){if(!need('ntQuitDate','퇴사일을 넣어 주세요.')||!need('ntReDate','재입사일을 넣어 주세요.'))return;return ntOpen({...base,quit:$('ntQuitDate').value,date:$('ntReDate').value,reason:$('ntReReason').value.trim()})}
  if(!need('ntHireDate','입사일을 넣어 주세요.'))return;ntOpen({...base,date:$('ntHireDate').value,re:false})};
$('ntRe').onchange=()=>{if(ntDoc){ntDoc.re=$('ntRe').checked;ntOpen(ntDoc)}};
['ntSendDate','ntManager'].forEach(id=>$(id).addEventListener('change',()=>{if(id==='ntManager')writePref('erp_nt_manager',ntManager());renderNoticeView();if(ntDoc&&!$('ntPreview').classList.contains('hidden'))$('ntPaper').innerHTML=ntPaperHtml(ntDoc)}));
$('ntClose').onclick=()=>{show($('ntPreview'),false);ntDoc=null};
$('ntPrint').onclick=()=>{if(!ntDoc)return;const old=document.title;document.title=$('ntPvName').textContent;document.body.classList.add('print-nt');
  const done=()=>{document.body.classList.remove('print-nt');document.title=old;window.removeEventListener('afterprint',done)};window.addEventListener('afterprint',done);window.print();setTimeout(()=>{if(!matchMedia('print').matches)done()},1500)};

// v106: 식비 상세 — 「가나안산업 N월」 식수현황 총 합계를 그 기간 다닌 직원에게 나눠 「26NN_식비 상세-가나안산업.xlsx」 만들기
// 기간 = 전달 26일 ~ 그달 25일. 표 중간에 '합계' 줄이 있으면(예: 6월 파일의 5/26~5/31) 그 앞부분은 따로 「전달_가나안 식비」 시트로 만듦(예시 2606과 같음)
// 한 사람 최대 = 다닌 평일(월~금, 입사일~퇴사일 안) × 3끼. 최대치 비율대로 나누고 남는 끼니는 큰 나머지 순으로 1끼씩 → 절대 최대를 넘지 않음
let mlData=null,mlCalc=[];
const ML_KEY='erp_meal_pref',ML_KINDS=['조식','중식','석식','야식','수기'];
function mlPref(){try{return JSON.parse(localStorage.getItem(ML_KEY)||'{}')||{}}catch(e){return {}}}
function mlSavePref(p){try{localStorage.setItem(ML_KEY,JSON.stringify(p))}catch(e){}}
function mlMsg(t,bad){const m=$('mlMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
function mlVal(v){if(v&&typeof v==='object'){if(v instanceof Date)return v;if('result' in v)return v.result;if(v.richText)return v.richText.map(x=>x.text).join('');if('text' in v)return v.text}return v}
function mlTxt(v){return String(mlVal(v)??'').replace(/\s/g,'')}
function mlNum(v){v=mlVal(v);if(typeof v==='number')return v;const n=Number(String(v??'').replace(/,/g,'').trim());return isFinite(n)?n:0}
function mlDate(v){v=mlVal(v);let d=null;if(v instanceof Date)d=new Date(v.getUTCFullYear(),v.getUTCMonth(),v.getUTCDate());else if(typeof v==='number'&&v>36000&&v<80000){const u=new Date(Date.UTC(1899,11,30)+v*864e5);d=new Date(u.getUTCFullYear(),u.getUTCMonth(),u.getUTCDate())}else if(typeof v==='string'){const m=v.match(/(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/);if(m)d=new Date(+m[1],m[2]-1,+m[3])}return d&&d.getFullYear()>=2000?d:null}
async function mlParse(file){
  if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 시도해주세요.');
  const wb=new ExcelJS.Workbook();await wb.xlsx.load(await file.arrayBuffer());
  const hasHead=w=>{for(let i=1;i<=15;i++)if(mlTxt(w.getRow(i).getCell(1).value)==='일자')return i;return 0};
  const ws=wb.worksheets.find(w=>w.name.replace(/\s/g,'').includes('식수현황')&&hasHead(w))||wb.worksheets.find(hasHead);
  if(!ws)throw new Error('「식수현황」 시트를 찾지 못했습니다. 가나안산업 N월 파일이 맞는지 확인해주세요.');
  const head=hasHead(ws),hr=ws.getRow(head),cols={};for(let c=2;c<=12;c++){const t=mlTxt(hr.getCell(c).value);if(ML_KINDS.includes(t))cols[t]=c}
  if(!Object.keys(cols).length)ML_KINDS.forEach((k,i)=>cols[k]=3+i);const kinds=ML_KINDS.filter(k=>cols[k]);
  // 몇 년 몇 월: 위쪽 칸의 '26년 9월' 글자 → 없으면 파일 이름 '가나안산업 9월'
  let year=null,month=null;for(let i=1;i<head&&!month;i++)ws.getRow(i).eachCell(c=>{const m=String(mlVal(c.value)??'').match(/(\d{2,4})\s*년\s*(\d{1,2})\s*월/);if(m&&!month){year=+m[1]<100?2000+ +m[1]:+m[1];month=+m[2]}});
  const fm=(file.name||'').normalize('NFC').match(/(\d{1,2})\s*월/);if(!month&&fm)month=+fm[1];
  // 날짜 줄 모으기('합계' 줄에서 구간이 끊김), 아래 '식단가' 줄에서 단가 읽기
  const secs=[];let cur=null,prices=[];
  for(let i=head+1;i<=Math.min(ws.rowCount,head+60);i++){const r=ws.getRow(i),a=mlTxt(r.getCell(1).value);
    if(a.startsWith('합계')){if(cur){secs.push(cur);cur=null}continue}
    let pr=0;r.eachCell((c,n)=>{if(!pr&&mlTxt(c.value)==='식단가')pr=n});if(pr){for(let n=pr+1;n<=pr+6;n++){const v=mlNum(r.getCell(n).value);if(v>0)prices.push(v)}continue}
    if(a.startsWith('계좌'))continue;
    const d=mlDate(r.getCell(1).value),vals=kinds.map(k=>mlNum(r.getCell(cols[k]).value));
    if(!d&&!vals.some(v=>v))continue;if(secs.length&&!cur&&!d)continue;
    if(!cur)cur={by:Object.fromEntries(kinds.map(k=>[k,0])),dates:[]};if(d)cur.dates.push(d);kinds.forEach((k,j)=>cur.by[k]+=vals[j])}
  if(cur)secs.push(cur);
  const use=secs.filter(x=>x.dates.length||kinds.some(k=>x.by[k]));if(!use.length)throw new Error('식수현황 표에서 날짜·식수를 읽지 못했습니다.');
  if(!month){const ds=use.at(-1).dates;if(ds.length){const e=new Date(Math.max(...ds));month=e.getMonth()+1;year=year||e.getFullYear()}}
  if(!month)throw new Error('몇 월 파일인지 알 수 없습니다. 파일 이름을 「가나안산업 N월.xlsx」로 해주세요.');
  if(!year){const ds=use.flatMap(x=>x.dates);year=ds.length?new Date(Math.max(...ds)).getFullYear():today().getFullYear()}
  const pStart=localDateKey(new Date(year,month-2,26)),pEnd=localDateKey(new Date(year,month-1,25));
  const sections=use.map((x,i)=>{const ds=x.dates.map(localDateKey).sort();const start=i===0?pStart:(ds[0]||pStart),end=i===use.length-1?pEnd:(ds.at(-1)||pEnd);
    const ed=parseDate(end),m=ed.getMonth()+1,total=Math.round(kinds.reduce((t,k)=>t+x.by[k],0));
    const price=prices.length?(prices.length>=use.length?prices[prices.length-use.length+i]:prices.at(-1)):0;
    return {month:m,year:ed.getFullYear(),start,end,total,by:x.by,price}});
  return {file:file.name,year,month,kinds,sections,priceFromFile:prices.length>0};
}
function mlWeekdays(a,b){if(!a||!b||a>b)return 0;let n=0;const d=parseDate(a),e=parseDate(b);for(;d<=e;d.setDate(d.getDate()+1)){const w=d.getDay();if(w>0&&w<6)n++}return n}
function mlSplit(total,caps){const sum=caps.reduce((a,b)=>a+b,0);if(!sum)return caps.map(()=>0);if(total>=sum)return caps.slice();
  const raw=caps.map(c=>total*c/sum),out=raw.map(Math.floor);let left=total-out.reduce((a,b)=>a+b,0);
  const ord=raw.map((r,i)=>[r-out[i],i]).sort((x,y)=>y[0]-x[0]||x[1]-y[1]);for(let k=0;left>0&&k<ord.length*2;k++){const i=ord[k%ord.length][1];if(out[i]<caps[i]){out[i]++;left--}}return out}
function mlPeople(sec){const site=$('mlSite').value,p=mlPref(),off=new Set(p.off||[]),depts=p.depts?.[site];
  return employees.filter(e=>siteOf(e)===site&&e.hire_date&&e.hire_date<=sec.end&&(!e.termination_date||e.termination_date>=sec.start)).map(e=>{const dept=String(e.department||'').trim()||'부서 미지정';
    const from=e.hire_date>sec.start?e.hire_date:sec.start,to=e.termination_date&&e.termination_date<sec.end?e.termination_date:sec.end,wd=mlWeekdays(from,to);
    return {e,dept,wd,cap:wd*3,on:!off.has(e.id)&&(!depts||depts.includes(dept))}}).sort((a,b)=>(a.e.hire_date||'').localeCompare(b.e.hire_date||'')||a.e.name.localeCompare(b.e.name,'ko'))}
function mlSecHtml(c,si){const s=c.sec,ok=c.ok,multi=mlCalc.length>1;let n=0;
  return `<div class="ml-sec">${multi?`<h3>${esc(s.month)}월_가나안 식비 <small>${esc(s.start)} ~ ${esc(s.end)}</small></h3>`:''}
<div class="ml-sum"><div class="ml-card"><small>기간</small><b>${esc(s.month)}월분</b><span>${esc(s.start)} ~ ${esc(s.end)} · 평일 ${mlWeekdays(s.start,s.end)}일</span></div>
<div class="ml-card"><small>총 합계</small><b>${s.total.toLocaleString()}끼</b><span>${mlData.kinds.map(k=>`${k} ${Math.round(s.by[k])}`).join(' · ')}</span></div>
<div class="ml-card"><small>사내 단가</small><b><input type="number" class="ml-price" data-mlprice="${si}" min="0" step="100" value="${esc(s.price)}">원</b><span>${mlData.priceFromFile?'파일의 식단가':'파일에 식단가가 없어 직접 입력'}</span></div>
<div class="ml-card ${ok?'ok':'bad'}"><small>나눈 합계 · ${c.on.length}명</small><b>${c.given.toLocaleString()}끼 ${ok?'✓ 맞음':'✕'}</b><span>${!c.on.length?'넣을 사람을 골라주세요':ok?`아무도 최대를 넘지 않습니다 (최대 합 ${c.capSum.toLocaleString()})`:`최대 합 ${c.capSum.toLocaleString()}끼라 ${(s.total-c.given).toLocaleString()}끼 모자랍니다`}</span></div></div>
<div class="ml-table-wrap"><table class="ml-table"><thead><tr><th>넣기</th><th>NO</th><th>성명</th><th>부서</th><th>입사 / 퇴사</th><th>다닌 평일</th><th>최대</th><th>식수</th></tr></thead><tbody>${c.ppl.map(x=>{const term=x.e.termination_date&&x.e.termination_date<=s.end;return `<tr class="${x.on?'':'off'}"><td><input type="checkbox" data-mlid="${esc(x.e.id)}"${x.on?' checked':''}></td><td>${x.on?++n:''}</td><td><b>${esc(x.e.name)}</b></td><td>${esc(x.dept)}</td><td>${esc(x.e.hire_date)}${term?` / <span class="ml-out">${esc(x.e.termination_date)} 퇴사</span>`:''}</td><td>${x.wd}일</td><td>${x.cap}</td><td class="ml-n">${x.on?x.meals:'-'}</td></tr>`}).join('')||'<tr><td colspan="8" class="ml-none">이 기간에 다닌 직원이 없습니다</td></tr>'}</tbody></table></div></div>`}
function renderMealView(){
  if(currentTab!=='식비')return;showErpView('mealView');show($('addBtn'),false);
  const p=mlPref(),sites=['대한전선'],sel=$('mlSite')/* v180: 식비 상세는 대한전선만 */;const cur=sel.value||p.site||'대한전선';
  sel.innerHTML=sites.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');sel.value=sites.includes(cur)?cur:(sites.includes('대한전선')?'대한전선':sites[0]||'');
  if(!$('mlPriceOut').value)$('mlPriceOut').value=p.priceOut||8000;
  show($('mlBody'),!!mlData);if(!mlData)return;
  mlCalc=mlData.sections.map(sec=>{if(!(sec.price>0))sec.price=Number(p.price)||6200;const ppl=mlPeople(sec),on=ppl.filter(x=>x.on),caps=on.map(x=>x.cap),cnt=mlSplit(sec.total,caps);on.forEach((x,i)=>x.meals=cnt[i]);
    const given=cnt.reduce((a,b)=>a+b,0);return {sec,ppl,on,given,capSum:caps.reduce((a,b)=>a+b,0),ok:given===sec.total&&on.length>0}});
  const allDepts=[...new Set(employees.filter(e=>siteOf(e)===sel.value&&!(e.termination_date&&e.termination_date<mlData.sections[0].start)).map(e=>String(e.department||'').trim()||'부서 미지정'))].sort((a,b)=>deptOrder(sel.value,a)-deptOrder(sel.value,b)||a.localeCompare(b,'ko')),dsel=p.depts?.[sel.value];
  $('mlDepts').innerHTML=allDepts.map(d=>`<label class="ml-chip"><input type="checkbox" data-mldept="${esc(d)}"${!dsel||dsel.includes(d)?' checked':''}> ${esc(d)}</label>`).join('')||'<span class="ml-none">직원이 없습니다</span>';
  $('mlSum').innerHTML=`<div class="ml-file">📄 ${esc(mlData.file)} → <b>${esc(mlFileName())}</b>${mlCalc.length>1?` · 시트 ${mlCalc.length}개 (${mlCalc.map(c=>c.sec.month+'월').join(', ')})`:''}</div>`;
  $('mlRows').innerHTML=mlCalc.map(mlSecHtml).join('');
  $('mlDown').disabled=!mlCalc.every(c=>c.ok);
}
function mlFileName(){return `${String(mlData.year).slice(2)}${String(mlData.month).padStart(2,'0')}_식비 상세-가나안산업.xlsx`}
// v107: 예시 파일(26NN_식비 상세-가나안산업)과 같은 모양 — 파란 머릿글(4F81BD·흰 글자), '합' 칸 주황(E46C0A)+빨간 굵은 테두리, 합계 줄 연두(EBF1DE), 회색 테두리(BFBFBF)
function mlSheet(wb,c,priceOut){const M=c.sec.month,price=Number(c.sec.price)||0,rows=c.on;
  const ws=wb.addWorksheet(`${M}월_가나안 식비`,{views:[{showGridLines:false}]});
  ws.columns=[{width:10.75},{width:19.75},{width:12.75},{width:12.75},{width:12.75},{width:12.75},{width:12.75},{width:12.75}];
  const NUM='_-* #,##0_-;\\-* #,##0_-;_-* "-"_-;_-@_-',fill=x=>({type:'pattern',pattern:'solid',fgColor:{argb:'FF'+x}}),YEL=fill('FFFFCC'),BLUE=fill('4F81BD'),ORG=fill('E46C0A'),GRN=fill('EBF1DE');
  const font=(b,white,sz)=>({name:'맑은 고딕',size:sz||10,bold:!!b,color:{argb:white?'FFFFFFFF':'FF000000'}});
  const G=st=>st?{style:st,color:{argb:'FFBFBFBF'}}:undefined,R=(x)=>({style:'thick',color:{argb:'FF'+(x||'C00000')}});
  const bd=(l,r,t,b)=>{const o={};if(l)o.left=l;if(r)o.right=r;if(t)o.top=t;if(b)o.bottom=b;return o};
  const put=(addr,{v,f,fl,al,b,num})=>{const x=ws.getCell(addr);if(v!==undefined)x.value=v;x.font=f||font();if(fl)x.fill=fl;x.alignment={vertical:'middle',...(al?{horizontal:al}:{})};if(b)x.border=b;if(num)x.numFmt=NUM};
  put('A1',{v:`■ ${M}월_가나안 식비`,f:font(1,0,11)});ws.getRow(1).height=30;ws.getRow(2).height=4.9;ws.getRow(4).height=4.9;
  put('A3',{v:'     기준 : ',f:font(1),al:'left'});put('B3',{v:'사내(원)',f:font(1),al:'center'});put('C3',{v:price,f:font(1),fl:YEL,num:1});put('E3',{v:'사외 (원)',f:font(1),al:'center'});put('F3',{v:priceOut,f:font(1),fl:YEL,num:1});
  // 5줄: 횟수 / 식비(원)
  const H=(addr,v,fl,b)=>put(addr,{v,f:font(1,1),fl,al:'center',b});
  H('A5',null,BLUE,bd(G('medium'),G('thin'),G('medium')));H('B5',null,BLUE,bd(G('thin'),null,G('medium')));
  H('C5','횟수',BLUE,bd(G('thick'),G('thin'),G('medium'),G('thin')));H('D5',undefined,BLUE,bd(null,null,G('medium'),G('thin')));H('E5',undefined,BLUE,bd(null,G('thin'),G('medium'),G('thin')));
  H('F5','식비(원)',BLUE,bd(null,G('thin'),G('medium'),G('thin')));H('G5',undefined,BLUE,bd(null,null,G('medium'),G('thin')));H('H5',undefined,BLUE,bd(null,G('thin'),G('medium'),G('thin')));
  ws.mergeCells('C5:E5');ws.mergeCells('F5:H5');
  // 6줄: NO 성명 사내 사외 합 사내 사외 합
  H('A6','NO',BLUE,bd(G('medium'),G('thin'),null,G('thick')));H('B6','성명',BLUE,bd(G('thin'),null,null,G('thick')));
  H('C6','사내',BLUE,bd(G('thick'),G('thin'),G('thin'),G('thick')));H('D6','사외',BLUE,bd(G('thin'),null,G('thin'),G('thick')));
  H('E6','합',ORG,bd(R(),R(),R(),G('thick')));H('F6','사내',BLUE,bd(null,G('thin'),G('thin'),G('thick')));H('G6','사외',BLUE,bd(G('thin'),null,G('thin'),G('thick')));H('H6','합',ORG,bd(R('FF0000'),R('FF0000'),R('FF0000'),G('thick')));
  rows.forEach((p,i)=>{const r=7+i,t=G('thin');
    put('A'+r,{v:i+1,f:font(1),al:'center',b:bd(G('medium'),t,t,t)});put('B'+r,{v:p.e.name,f:font(1),al:'center',b:bd(t,null,t,t)});
    put('C'+r,{v:p.meals,num:1,b:bd(G('thick'),t,t,t)});put('D'+r,{v:null,num:1,b:bd(G('thick'),t,t,t)});
    put('E'+r,{v:{formula:`SUM(C${r}:D${r})`,result:p.meals},num:1,b:bd(R(),R(),t,t)});
    put('F'+r,{v:{formula:`C${r}*$C$3`,result:p.meals*price},num:1,b:bd(null,t,t,t)});put('G'+r,{v:{formula:`D${r}*$F$3`,result:0},num:1,b:bd(t,null,t,t)});
    put('H'+r,{v:{formula:`SUM(F${r}:G${r})`,result:p.meals*price},num:1,b:bd(R(),R(),t,t)})});
  const last=6+rows.length,sr=last+1,tot=c.given,res={C:tot,D:0,E:tot,F:tot*price,G:0,H:tot*price};
  put('A'+sr,{v:'합 계',f:font(1),fl:GRN,al:'center',b:bd(G('medium'),G('thick'),G('thick'),G('medium'))});put('B'+sr,{f:font(1),fl:GRN,b:bd(null,G('thick'),G('thick'),G('medium'))});ws.mergeCells(`A${sr}:B${sr}`);
  ['C','D','E','F','G','H'].forEach(L=>{const red=L==='E'||L==='H';put(L+sr,{v:{formula:`SUM(${L}7:${L}${last})`,result:res[L]},f:font(1),fl:red?YEL:GRN,num:1,
    b:red?bd(R(),R(),G('thick'),R()):bd(L==='F'?null:G('thin'),L==='F'?G('thin'):null,G('thick'),G('medium'))})});
  for(let r=3;r<=sr;r++)if(r!==4)ws.getRow(r).height=19.9;
  ws.pageSetup={paperSize:9,orientation:'portrait',scale:85,fitToHeight:0,margins:{left:0.25,right:0.25,top:0.75,bottom:0.75,header:0.3,footer:0.3}}}
async function mlDownload(){
  if(!mlData||!mlCalc.length||!mlCalc.every(c=>c.ok))return;if(!window.ExcelJS)return alert('엑셀 기능을 불러오지 못했습니다.');
  const priceOut=Number($('mlPriceOut').value)||0,wb=new ExcelJS.Workbook();mlCalc.forEach(c=>mlSheet(wb,c,priceOut));
  const buf=await wb.xlsx.writeBuffer(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  a.download=mlFileName();document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  const p=mlPref();p.price=mlCalc.at(-1).sec.price;p.priceOut=priceOut;p.site=$('mlSite').value;mlSavePref(p);
}
async function mlLoadFile(f){if(!f)return;if(!/\.xlsx$/i.test(f.name))return mlMsg('.xlsx 엑셀 파일만 넣을 수 있습니다.',true);mlMsg('파일을 읽는 중…');
  try{mlData=await mlParse(f);mlMsg('')}catch(e){mlData=null;mlMsg(e.message||String(e),true)}renderMealView()}
$('mlFile').onchange=e=>{mlLoadFile(e.target.files[0]);e.target.value=''};
['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(currentTab==='식비'&&e.dataTransfer?.types?.includes('Files')){e.preventDefault();if(t==='drop')mlLoadFile(e.dataTransfer.files[0])}}));
$('mlSite').onchange=()=>{const p=mlPref();p.site=$('mlSite').value;mlSavePref(p);renderMealView()};
$('mealView').addEventListener('change',e=>{const t=e.target;const p=mlPref();
  if(t.dataset.mlid){const off=new Set(p.off||[]);t.checked?off.delete(t.dataset.mlid):off.add(t.dataset.mlid);p.off=[...off];mlSavePref(p);renderMealView()}
  else if(t.dataset.mldept!==undefined){const site=$('mlSite').value;p.depts=p.depts||{};p.depts[site]=[...document.querySelectorAll('#mlDepts [data-mldept]')].filter(x=>x.checked).map(x=>x.dataset.mldept);mlSavePref(p);renderMealView()}
  else if(t.dataset.mlprice!==undefined&&mlData){mlData.sections[+t.dataset.mlprice].price=Number(t.value)||0;renderMealView()}});
$('mlDown').onclick=()=>mlDownload().catch(e=>alert('엑셀을 만들지 못했습니다: '+(e.message||e)));
// v108: 세원 급여 맞춰보기 (야간 만근 주는 실제 출퇴근 기록으로 셈, 기록 없으면 세원 심야 값) — 세원 「N월 가나안」 근태 파일(.XLS)과 가치업 근무기록을 날마다 비교, 교통비(조·정·잔, 야간교통비) 확인
// 규칙은 「세원 근무시간」 표 + 4~10월 실제 급여와 맞춰 본 값(퇴근은 10분 여유 후 30분 내림, 지각 30분 올림, 조퇴 30분 내림)
// 파일 내용은 화면 메모리에만 둠(저장 안 함). 기기에 남기는 것: 고른 결정·이름 짝·공휴일·정시교통비 규칙(localStorage erp_pay_pref)
const PY_KEY='erp_pay_pref',PY_F=['잔업','특근','특근잔업','심야','시간공제'],PY_TR={조:5000,정:2000,잔:5000},PY_NIGHT_WEEK=100000;
const PY_HOL=['2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-03-01','2026-03-02','2026-05-05','2026-05-24','2026-05-25','2026-06-03','2026-06-06','2026-08-15','2026-08-17','2026-09-24','2026-09-25','2026-09-26','2026-10-03','2026-10-05','2026-10-09','2026-12-25',
 '2027-01-01','2027-02-06','2027-02-07','2027-02-08','2027-02-09','2027-03-01','2027-05-05','2027-05-13','2027-06-06','2027-08-15','2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-03','2027-10-04','2027-10-09','2027-10-11','2027-12-25','2027-12-27'];
let pyS=null,pyG=null,pyTab='grid',pyRes=null;
function pyPref(){try{return JSON.parse(localStorage.getItem(PY_KEY)||'{}')}catch{return{}}}
function pySavePref(p){try{localStorage.setItem(PY_KEY,JSON.stringify(p))}catch{}}
function pyMsg(t,bad){const m=$('pyMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
let pyLibP=null;
function pyLib(){if(window.XLSX)return Promise.resolve();if(!pyLibP)pyLibP=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';s.onload=ok;s.onerror=()=>{pyLibP=null;no(new Error('엑셀 읽기 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 해주세요.'))};document.head.appendChild(s)});return pyLibP}
// 세원 .XLS는 EXTERNSHEET(0x17) 기록이 깨져 있어 SheetJS가 못 읽음('Bad ExternSheet') → 그 기록만 건너뛰게 바꿔서 다시 읽기(원본 파일은 안 바뀜)
function pyFixXls(u8){const cfb=XLSX.CFB.read(u8,{type:'array'});const e=XLSX.CFB.find(cfb,'Workbook')||XLSX.CFB.find(cfb,'Book');if(!e)throw new Error('엑셀 파일을 읽지 못했습니다.');const d=e.content;let i=0;while(i+4<=d.length){const t=d[i]|(d[i+1]<<8),l=d[i+2]|(d[i+3]<<8);if(t===0x17){d[i]=0xFF;d[i+1]=0x7F}i+=4+l}return XLSX.CFB.write(cfb,{type:'array'})}
async function pyRows(f){await pyLib();const u8=new Uint8Array(await f.arrayBuffer());let wb;try{wb=XLSX.read(u8,{type:'array',cellDates:true})}catch(e){if(!/ExternSheet/i.test(e.message||''))throw e;wb=XLSX.read(pyFixXls(u8),{type:'array',cellDates:true,cellFormula:false})}return wb.SheetNames.map(n=>({name:n,rows:XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:null,blankrows:true}),merges:wb.Sheets[n]['!merges']||[],cols:wb.Sheets[n]['!cols']||[],r0:wb.Sheets[n]['!ref']?XLSX.utils.decode_range(wb.Sheets[n]['!ref']).s.r:0,c0:wb.Sheets[n]['!ref']?XLSX.utils.decode_range(wb.Sheets[n]['!ref']).s.c:0}))}
const pyNum=v=>{const n=Number(String(v??'').replace(/,/g,'').trim());return isFinite(n)?n:0};
// 이름 맞추기: '(퇴사) 세원_김진홍 에바OP 26/8/11' → '김진홍', '김철진1'·'박경숙A' → 끝 숫자·영문 뗌
function pyName(v){let t=String(v??'').replace(/\(퇴사\)/g,' ').replace(/^\s*(미화단기|세원)[\s_]*/,'').trim();t=t.split(/[\s_]/)[0]||'';return t.replace(/[0-9A-Za-z]+$/,'')}
const pyYmd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function pyDate(v){if(v instanceof Date){const d=new Date(v.getTime()+30000);d.setSeconds(0,0);return d}const m=String(v??'').match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:\D+(\d{1,2}):(\d{2}))?/);return m?new Date(+m[1],m[2]-1,+m[3],+(m[4]||0),+(m[5]||0)):null}
// ① 세원 「N월 가나안」: A2 '급여자료 …:2026/09/01 ~ 2026/09/28', 3줄 날짜(MM/DD)·'합 계', 사람마다 근태/기본/잔업/특근/특근잔업/심야/시간공제/교통비 줄
function pyParseS(sheets){
  for(const sh of sheets){const R=sh.rows;let per=null,hr=-1;
    for(let i=0;i<Math.min(R.length,8);i++){const line=(R[i]||[]).map(x=>x==null?'':String(x)).join(' ');const m=line.match(/(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\s*~\s*(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})/);if(m&&!per)per={from:new Date(+m[1],m[2]-1,+m[3]),to:new Date(+m[4],m[5]-1,+m[6])};if((R[i]||[]).some(x=>/^\d{1,2}\/\d{1,2}$/.test(String(x??'').trim()))&&hr<0)hr=i}
    if(!per||hr<0)continue;
    const H=R[hr],cols=[];H.forEach((x,c)=>{const m=String(x??'').trim().match(/^(\d{1,2})\/(\d{1,2})$/);if(m){let y=per.from.getFullYear();if(+m[1]<per.from.getMonth()+1&&per.from.getMonth()===11)y++;cols.push({c,d:pyYmd(new Date(y,m[1]-1,+m[2]))})}});
    const H2=R[hr+1]||[],sc={};H2.forEach((x,c)=>{const k=String(x??'').trim();if(k&&c>cols[cols.length-1].c)sc[k]=c});
    const ppl=new Map();
    for(let i=hr+1;i<R.length;i++){const r=R[i]||[];if(String(r[2]??'').trim()!=='근태')continue;const raw=String(r[1]??'').trim();if(!raw)continue;const nm=pyName(raw);
      const p=ppl.get(nm)||{name:nm,raw,days:{},sum:{},at:{근태:i}};
      cols.forEach(({c,d})=>{const g=p.days[d]||(p.days[d]={근태:'',교통비:'',잔업:0,특근:0,특근잔업:0,심야:0,시간공제:0,기본:0});const t=String(r[c]??'').trim();if(t&&t!=='0')g.근태=(g.근태?g.근태+' ':'')+t});
      for(let j=i+1;j<Math.min(i+9,R.length);j++){const rr=R[j]||[];const lab=String(rr[2]??'').trim();if(lab==='근태')break;if(p.at.근태===i&&lab)p.at[lab]=j;
        cols.forEach(({c,d})=>{const g=p.days[d];if(lab==='교통비'){const t=String(rr[c]??'').trim();if(t&&t!=='0')g.교통비+=t}else if(lab in g)g[lab]+=pyNum(rr[c])})}
      ['결근','년차','유급','무급','경조','지각','조퇴','외출','조출','정퇴','잔퇴','기본','잔업','특근','특잔','심야','차감'].forEach(k=>{if(sc[k]!=null)p.sum[k]=(p.sum[k]||0)+pyNum(r[sc[k]])});
      ppl.set(nm,p)}
    if(!ppl.size)continue;
    const hc=H2.findIndex((x,c)=>c>cols[cols.length-1].c&&String(x??'').trim()==='시간');
    return{from:pyYmd(per.from),to:pyYmd(per.to),days:cols.map(x=>x.d),ppl:[...ppl.values()],sheet:{name:sh.name,rows:R,merges:sh.merges||[],widths:sh.cols||[],r0:sh.r0||0,c0:sh.c0||0,hr,cols,sc,hc:hc<0?cols[cols.length-1].c+3:hc}}}
  throw new Error('세원 「N월 가나안」 근태 파일 모양이 아닙니다. (윗줄에 기간 「2026/09/01 ~ 2026/09/28」, 날짜 칸, 사람마다 「근태」 줄이 있어야 합니다)')}
// ② 가치업 근무기록: 시트마다 날짜/매장명/이름/출근/퇴근 …
function pyParseG(sheets,into){let n=0;
  for(const sh of sheets){const R=sh.rows;const hi=R.findIndex(r=>(r||[]).some(x=>String(x??'').trim()==='날짜')&&(r||[]).some(x=>String(x??'').trim()==='출근'));if(hi<0)continue;
    const H=R[hi].map(x=>String(x??'').trim()),ci={d:H.indexOf('날짜'),n:H.indexOf('이름'),i:H.indexOf('출근'),o:H.indexOf('퇴근')};
    for(let k=hi+1;k<R.length;k++){const r=R[k]||[];const d=pyDate(r[ci.d]);if(!d)continue;const nm=pyName(r[ci.n]??sh.name);if(!nm)continue;
      const m=into.get(nm)||{name:nm,raw:String(r[ci.n]??sh.name).trim(),days:{}};if(/화성/.test(sh.name+' '+(r||[]).join(' ')))m.hwa=true; // 화성 근무는 교통비 없음(사용자 12-01)
      m.days[pyYmd(d)]={i:pyDate(r[ci.i]),o:pyDate(r[ci.o])};into.set(nm,m);n++;
      into.raw=into.raw||new Map();const rw=into.raw.get(nm)||{H:R[hi],sheet:sh.name,rows:new Map()};rw.rows.set(pyYmd(d),r);into.raw.set(nm,rw)}}
  return n}
const pyMin=(dt,base)=>Math.round((dt-base)/60000);
const pyOv=(a,b,c,d)=>Math.max(0,Math.min(b,d)-Math.max(a,c));
const pyH=m=>Math.round(m/30)/2; // 분 → 0.5시간 단위
function pyKind(ymd,hol){const w=new Date(ymd+'T00:00:00').getDay();return(w===0||hol.has(ymd))?'휴':w===6?'토':'평'}
// 출퇴근 → 그날 값. 반환 {잔업,특근,특근잔업,심야,시간공제,교통비:'조/정' 등,code,note}
function pyCalc(ymd,io,hol,pref){
  const r={잔업:0,특근:0,특근잔업:0,심야:0,시간공제:0,tr:[],code:'',night:false};
  if(!io||!io.i){r.code='기록없음';r.none=true;return r}
  if(!io.o){r.code='퇴근없음';r.none=true;return r}
  const base=new Date(ymd+'T00:00:00'),kind=pyKind(ymd,hol);
  const im=pyMin(io.i,base);let om=pyMin(io.o,base);om=Math.floor((om+10)/30)*30;
  if(om-im>20*60||om<=im){r.code='기록이상';r.none=true;return r}
  const night=im>=12*60;r.night=night&&kind==='평';
  if(!night){
    let st=510,late=0;if(im>st){late=Math.ceil((im-st)/30)*30;st+=late}
    const brk=pyOv(st,om,750,810)+pyOv(st,om,1110,1140);const work=om-st-brk,sim=pyOv(st,om,1320,1800);
    if(kind==='평'){const need=480-late-(late?0:0);const base8=Math.min(work,480);
      r.잔업=pyH(Math.max(0,work-(480-late)));
      const short=late+Math.max(0,(480-late)-work);r.시간공제=short?-pyH(short):0;r.심야=pyH(sim);
      const ot=r.잔업;
      if(pref.jung==='1830'?om>=1110:om===1050&&!late)r.tr.push('정');
      if(om>=1230)r.tr.push('잔');
      r.code='주'+(ot?ot:'')+(r.시간공제?String(r.시간공제):'')}
    else{r.특근=pyH(Math.min(work,480));r.특근잔업=pyH(Math.max(0,work-480));r.심야=pyH(sim);
      if(kind==='휴')r.tr.push('조','정');else if(work>=480)r.tr.push('잔');
      r.code=(kind==='토'?'특':'휴')+r.특근+(r.특근잔업?'+'+r.특근잔업:'')}
  }else{
    const cands=kind==='평'?[1110,1230]:kind==='토'?[990,1110,1230]:[1050,1110,1230];
    let st=cands.find(c=>c>=im-10);if(st==null)st=Math.ceil(im/30)*30;
    const span=om-st,brk=span<=600?60:90,work=span-brk,nm=pyOv(st,om,1320,1800);
    let sim=nm-(nm>180?brk:0);if(kind==='평'&&st===1230&&om>=1800&&brk===60)sim=390; // 20:30~06:30은 새벽 쉬는시간 → 심야 6.5
    r.심야=pyH(Math.max(0,sim));if(st===1050&&om===1590)r.pat='1730-0230';
    if(kind==='평'){r.잔업=pyH(Math.max(0,work-480));r.시간공제=work<480?-pyH(Math.ceil((480-work)/30)*30):0;r.code='야'+(r.잔업||'')+(r.시간공제?String(r.시간공제):'')}
    else{r.특근=pyH(Math.min(work,480));r.특근잔업=pyH(Math.max(0,work-480));if(kind==='휴')r.tr.push('조','정');r.code=(kind==='토'?'야특':'야휴')+r.특근+(r.특근잔업?'+'+r.특근잔업:'')}
  }
  return r}
/* v273: 빨간날(일·공휴일) 통근 운행한 날은 교통비가 없음(10월 도급비: 10/5·10/9는 모두 없음, 일요일만 조/정) → 날짜마다 사용자가 고름. 안 고르면 전과 같음(기록 계산 조·정, 최종은 세원 파일 값) */
const PY_TRD={없음:[],조정:['조','정'],조:['조'],정:['정']};
const pyTrOf=s=>['조','정','잔'].filter(k=>String(s||'').includes(k));
function pyCompute(){
  const p=pyPref(),hol=new Set(p.hol||PY_HOL),dec=p.dec||{},pair=p.pair||{};
  const gmap=pyG||new Map(),used=new Set();
  const rows=pyS.ppl.map(sp=>{const gk=pair[sp.name]||sp.name,g=gmap.get(gk);if(g)used.add(g.name);
    const cells=pyS.days.map(d=>{const s=sp.days[d]||{};const sAny=PY_F.some(f=>s[f])||s.교통비||(s.근태&&!/^0$/.test(s.근태));const io=g?.days[d];
      if(!io&&!sAny)return null;
      const c=pyCalc(d,io,hol,p),st=pyTrOf(s.교통비),diff=[];
      const red=pyKind(d,hol)==='휴'&&!g?.hwa&&(!c.none||s.특근>0),trd=red?PY_TRD[(p.trd||{})[d]]:undefined;if(trd&&!c.none)c.tr=[...trd];
      if(!c.none){PY_F.forEach(f=>{if(Math.abs((c[f]||0)-(s[f]||0))>0.001)diff.push(f)});if(c.tr.join()!==st.join()&&!g?.hwa)diff.push('교통비')}
      else{if(g&&sAny&&!/(년차|연차|유급|결근|무급|무휴|경조|휴가)/.test(s.근태))diff.push('기록');if(trd&&trd.join()!==st.join())diff.push('교통비')} // 가치업에 아예 없는 사람은 날마다 안 띄우고 위 '이름이 안 맞는 사람'에서 짝짓기
      const key=`${pyS.from}|${sp.name}|${d}`,pick=dec[key]||(trd&&diff.length===1&&diff[0]==='교통비'?'g':''); // 날짜로 고른 교통비만 다르면 고른 것으로 봄
      return{d,s,c,st,diff,key,pick,io,red,trd}});
    return{name:sp.name,raw:sp.raw,g,cells,sum:sp.sum,hwa:!!g?.hwa}});
  // v159: 17:30~02:30 야간은 쉬는 시간이 그때그때 달라 값이 달라짐 → 그 달 세원 청구 파일에서 같은 시간대 날에 가장 많이 나온 값으로(사용자 12-02)
  const PF=['잔업','특근','특근잔업','심야','시간공제'],cnt=new Map();
  rows.forEach(r=>r.cells.forEach(x=>{if(x&&x.c.pat&&PF.some(f=>x.s[f])){const k=JSON.stringify(PF.map(f=>x.s[f]||0));cnt.set(k,(cnt.get(k)||0)+1)}}));
  const best=[...cnt.entries()].sort((a,b)=>b[1]-a[1])[0];
  if(best){const v=JSON.parse(best[0]);rows.forEach(r=>r.cells.forEach(x=>{if(!x||!x.c.pat)return;PF.forEach((f,i)=>x.c[f]=v[i]);x.c.patMode=best[1];
    const df=x.diff.filter(f=>!PY_F.includes(f));PY_F.forEach(f=>{if(Math.abs((x.c[f]||0)-(x.s[f]||0))>0.001)df.push(f)});x.diff=df}))}
  const extraG=[...gmap.values()].filter(g=>!used.has(g.name)&&pyS.days.some(d=>g.days[d]?.i));
  pyRes={rows,extraG,hol,patMode:best?{v:JSON.parse(best[0]),n:best[1]}:null}}
function pyFinal(x){ // 고른 결과로 그날 값
  if(!x)return null;if(x.pick==='g'&&!x.c.none)return{...x.c};return{...x.s,tr:x.trd&&x.pick!=='s'?x.trd:x.st,night:(x.s.심야>0)&&pyKind(x.d,pyRes.hol)==='평'}} // 기본은 세원 파일 값(사용자 결정), '기록대로' 고른 날만 출퇴근 계산값
// 야간 만근 주(9월 도급비·4~10월과 맞춰 봄): 월~금 한 주는 평일이 3일 이상 들어 있는 달에 지급(9/28~30 주는 9월, 9/1~4 주도 9월).
// 그 달 안의 평일만 봄. 공휴일·연차·유급·안 나온 날은 빼고(9월 신건수: 야간 3일+쉰 2일도 1주), 나머지 날이 모두 야간이면 1주 = 100,000(AB 5만 + AC 5만). 야간·주간이 섞인 주는 '일할 확인'으로 표시만.
// v278(사용자 12-30): 주 중간에 조가 바뀐 주는 야간조였던 날만 하루 20,000. 야간조 기간에 낀 공휴일·연차·유급도 하루로 셈, 결근·무급은 뺌.
//   낀 날이 어느 조인지는 그 주 앞 근무일의 조를 따라감(앞이 없으면 다음 근무일). 앞뒤 조가 다르면(경계) ⚠ 표시하고 화면에서 고를 수 있음 → pref.nwd['이름|날짜'] = 1 교통비 지급 / 0 미지급
const pyNightOwn=(b,i)=>{const nd=v=>v==='n'||v==='d',p=b.slice(0,i).filter(nd).pop(),q=b.slice(i+1).find(nd);return{k:p||q||'',edge:!!p&&!!q&&p!==q}};
function pyNightWeeks(row){const hol=pyRes.hol,y=+pyS.from.slice(0,4),m=+pyS.from.slice(5,7)-1,first=new Date(y,m,1),last=new Date(y,m+1,0),idx=new Map(pyS.days.map((d,i)=>[d,i])),pref=pyPref();
  // 4~10월 127인월과 맞춰 본 규칙: 주간이 하루도 없으면 1주 100,000(공휴일·유급·무급이 껴도). 주간이 섞인 주, 주 중간에 퇴사한 주는 야간 1일 20,000 (유급이 껴도 1주 — 8월 여름휴가 주를 4만으로 준 건 사용자 확인 필요)
  const emp=(typeof employees!=='undefined'?employees:[]).find(e=>pyName(e.name)===row.name&&siteOf(e)==='세원'),termRaw=emp?.termination_date||'';
  let term=termRaw;pyS.days.forEach((d,i)=>{const x=row.cells[i];if(x&&/퇴사/.test(x.s.근태||'')&&(!term||d<term))term=d});
  const st=d=>{if(hol.has(d))return'h';const i=idx.get(d),x=i!=null?row.cells[i]:null;if(x&&/(년차|연차|유급|경조|휴가)/.test(x.s.근태||''))return'l';
    if(x&&!x.c.none)return x.c.night?'n':'d';if(x)return pyFinal(x)?.night?'n':(x.s.기본||x.s.잔업||x.s.특근?'d':'-');
    const io=row.g?.days[d];if(io&&io.i){const c=pyCalc(d,io,hol,pref);return c.none?'-':c.night?'n':'d'}return'-'};
  const hire=emp?.hire_date||'',off=(d,x)=>(hire&&d<hire)||(term&&d>term)||/(결근|무급|무휴|퇴사)/.test(x?.s.근태||'');
  const calLv=d=>!!emp&&calendarEvents.some(ev=>['연차','휴가'].includes(ev.event_type)&&ev.employee_id===emp.id&&Number(ev.leave_days)!==0.5&&ev.start_date&&String(ev.start_date).slice(0,10)<=d&&String(ev.end_date||ev.start_date).slice(0,10)>=d); // 근태 파일에 기록이 없어도 공유달력에 연차가 있으면 연차로 봄(사용자 12-30 「연차면 지급」)
  const holSh=x=>!x?'':!x.c.none&&x.io?.i?(x.io.i.getHours()>=12?'n':'d'):x.s.특근>0?(x.s.심야>0?'n':'d'):''; // 공휴일에 일했으면 그날 실제 조
  const out=[];const mon=new Date(first);mon.setDate(first.getDate()-((first.getDay()+6)%7));
  for(;mon<=last;mon.setDate(mon.getDate()+7)){const wd=[0,1,2,3,4].map(k=>{const d=new Date(mon);d.setDate(mon.getDate()+k);return d}).filter(d=>d.getMonth()===m);if(wd.length<3)continue;
    const ds=wd.map(pyYmd),a=ds.map(st),n=a.filter(v=>v==='n').length,dd=a.filter(v=>v==='d').length,lv=a.filter(v=>v==='l').length;
    const fri=new Date(mon);fri.setDate(mon.getDate()+4);const quit=term&&term>=pyYmd(mon)&&term<pyYmd(fri);
    const why=!n?'':dd?'주간 섞임':quit?'주 중간 퇴사':''; // 유급이 껴도 1주(사용자 확인 11-30)
    const chk=n>0&&!why&&lv>=3; // 유급 3일 이상 낀 주(여름휴가 등)는 10만으로 두고 확인 표시(8/3 주는 예전에 일할 4만으로 줬음)
    const cr=ds.map(()=>0),ask=[];if(n&&dd){const xs=ds.map(d=>{const i=idx.get(d);return i!=null?row.cells[i]:null}),b=a.map((v,i)=>v==='h'?holSh(xs[i])||v:v);
      a.forEach((v,i)=>{if(v==='n'||v==='d'||off(ds[i],xs[i]))return;const own=v==='h'&&b[i]!=='h'?{k:b[i],edge:false}:pyNightOwn(b,i),blank=v==='-'&&!calLv(ds[i]),set=(pref.nwd||{})[`${row.name}|${ds[i]}`];
        cr[i]=set!=null?+set:!blank&&own.k==='n'?1:0;if(own.edge||(blank&&own.k==='n')||set!=null)ask.push({d:ds[i],v:v==='-'&&!blank?'l':v,on:cr[i],set:set!=null})})}
    const nc=n+cr.reduce((p,v)=>p+v,0);
    out.push({k:pyYmd(mon),ds,a,n:nc,wn:n,cr,ask,mix:n>0&&dd>0,lv,chk,ok:n>0&&!why,part:n>0&&!!why,why,amt:!n?0:why?nc*20000:PY_NIGHT_WEEK})}
  return out}
function pyTrRows(){
  return pyRes.rows.map(r=>{const c={조:0,정:0,잔:0};r.cells.forEach(x=>{const f=pyFinal(x);if(f)(f.tr||[]).forEach(k=>c[k]++)});
      const sf={조:r.sum.조출||0,정:r.sum.정퇴||0,잔:r.sum.잔퇴||0};const sd={조:0,정:0,잔:0};r.cells.forEach(x=>x&&x.st.forEach(k=>sd[k]++));
      const wk=pyNightWeeks(r),nw=wk.filter(w=>w.ok).length,amt=wk.reduce((a,w)=>a+w.amt,0),ab=amt/2,money=c.조*PY_TR.조+c.정*PY_TR.정+c.잔*PY_TR.잔;
      if(r.hwa)return{r,c:{조:0,정:0,잔:0},sf,sd,wk:[],nw:0,amt:0,ab:0,ac:0,money:0,hwa:true}; // 화성: 교통비 없음
      return{r,c,sf,sd,wk,nw,amt,ab,ac:amt-ab+money,money}});}
const pyFmt=n=>(Math.round(n*100)/100).toLocaleString('ko-KR');
function pyCellTip(x){const S=x.s,C=x.c;const io=x.io?`가치업 ${x.io.i?x.io.i.toTimeString().slice(0,5):'-'}~${x.io.o?x.io.o.toTimeString().slice(0,5):'-'}`:'가치업 기록 없음';
  const df=x.diff.map(f=>f==='교통비'?`교통비 세원 ${x.st.join('/')||'없음'} · 기록 ${C.tr.join('/')||'없음'}`:f==='기록'?'세원에만 있음':`${f} 세원 ${S[f]||0} · 기록 ${C[f]||0}`).join(' / ');return io+(df?' — '+df:'')}
/* v275: 「기록대로·세원대로」를 누를 때마다 표를 새로 그려 표 안 스크롤이 맨 위로 튀었음(사용자 12-30)
   → 같은 달·같은 탭을 다시 그릴 때만 보던 자리로 되돌림. 탭·달·공장이 바뀌면 전처럼 맨 위부터 */
function keepScroll(id,keyOf,draw){const box=$(id),q=()=>[...box.querySelectorAll('.py-wrap,.sws-scroll')],y=window.scrollY,old=q().map(x=>[x.scrollTop,x.scrollLeft]),was=box.dataset.view;
  draw();const key=String(keyOf());box.dataset.view=key;if(was!==key)return;
  q().forEach((x,i)=>{if(old[i]){x.scrollTop=old[i][0];x.scrollLeft=old[i][1]}});if(window.scrollY!==y)window.scrollTo(0,y)}
function renderPayView(){keepScroll('pyOut',()=>pyTab+'|'+(pyS?pyYm():''),payViewDraw)}
function payViewDraw(){
  if(currentTab!=='급여')return;showErpView('payView');show($('addBtn'),false);if(!pyG&&!pyDelBusy&&pyGOff!==pyYm()&&gcuAuto('py'))return;$('pyDelG').disabled=!pyG;$('pyDelG').textContent=pyS?`${+pyYm().slice(5)}월 가치업 지우기`:'가치업 지우기';
  pySaveUi();show($('pyBody'),!!pyS);if(!pyS)return;autoSaveLater('py');
  pyCompute();const p=pyPref(),R=pyRes;
  let tot=0,same=0,bad=0,open=0;R.rows.forEach(r=>r.g&&r.cells.forEach(x=>{if(!x)return;tot++;if(x.diff.length){bad++;if(!x.pick)open++}else same++}));
  const gN=pyG?pyG.size:0;
  $('pySum').innerHTML=`<div><span>기간</span><b>${esc(pyS.from.slice(5).replace('-','/'))} ~ ${esc(pyS.to.slice(5).replace('-','/'))}</b></div><div><span>세원 파일</span><b>${R.rows.length}명</b></div><div><span>가치업</span><b>${gN?gN+'명':'<em>아직 안 넣음</em>'}</b></div><div><span>맞춰본 날</span><b>${tot}</b></div><div><span>같음</span><b class="ok">${same}</b></div><div><span>다름</span><b class="ng">${bad}</b>${bad?`<small>${open?`남은 것 ${open}`:'다 골랐음'}</small>`:''}</div>`;
  const holIn=pyS.days.filter(d=>R.hol.has(d));
  $('pyOpts').innerHTML=`<label>정시교통비(정) <select id="pyJung"><option value="1730"${p.jung!=='1830'?' selected':''}>평일 17:30 퇴근한 날</option><option value="1830"${p.jung==='1830'?' selected':''}>평일 18:30 이후 퇴근한 날</option></select></label>
  <span class="py-hol">공휴일: ${holIn.length?holIn.map(d=>`<b>${+d.slice(5,7)}/${+d.slice(8)}</b>`).join(' '):'없음'} <button type="button" class="ghost sm" id="pyHolEdit">공휴일 고치기</button></span>`;
  const redD=pyS.days.map((d,i)=>({d,x:R.rows.map(r=>r.cells[i]).filter(x=>x&&x.red)})).filter(o=>o.x.length),WK='일월화수목금토';
  $('pyOpts').innerHTML+=redD.length?`<div class="py-trd"><b>빨간날 교통비</b><small>통근 운행한 날은 「교통비 없음」으로 고르세요. 고르면 그날 일한 모두에게 바로 적용됩니다.</small><div>${redD.map(({d,x})=>{const v=(p.trd||{})[d]||'',n=x.filter(y=>y.st.length).length;return`<label class="${PY_TRD[v]?'on':''}"><span>${+d.slice(5,7)}/${+d.slice(8)}(${WK[new Date(d+'T00:00:00').getDay()]}) · ${x.length}명</span><select data-pytrd="${d}">${[['','안 고름 (세원 파일대로)'],['없음','통근 운행 · 교통비 없음'],['조정','조기+정시 7,000원'],['조','조기만 5,000원'],['정','정시만 2,000원']].map(([k,t])=>`<option value="${k}"${k===v?' selected':''}>${t}</option>`).join('')}</select><small>세원 파일: ${n?`교통비 있음 ${n}명${n<x.length?` · 없음 ${x.length-n}명`:''}`:'모두 없음'}</small></label>`}).join('')}</div></div>`:'';
  /* v279: 이름이 안 맞는 사람(당일 퇴사·청구할 수 없는 사람)을 「도급비에서 빼기」로 고름(사용자 12-30). 그 달 설정 mon[달][이름].out에 두어 중간저장에 같이 남고, 근태 자료는 그대로 */
  const outS=pyOutSet(),noG=pyG?R.rows.filter(r=>!r.g||outS.has(r.name)):[];
  $('pyPair').innerHTML=pyG&&(noG.length||R.extraG.length)?`<div class="py-pair"><b>이름이 안 맞는 사람</b> ${noG.map(r=>{const o=outS.has(r.name);return`<label class="${o?'out':''}">${esc(r.name)} → <select data-pypair="${esc(r.name)}"><option value="">${r.g?'도급비에 넣기':'(가치업에 없음)'}</option><option value="${PY_OUT}"${o?' selected':''}>도급비에서 빼기</option>${R.extraG.map(g=>`<option value="${esc(g.name)}">${esc(g.name)}</option>`).join('')}</select></label>`}).join('')}${R.extraG.length?`<span class="py-extra">가치업에만: ${R.extraG.map(g=>esc(g.name)).join(', ')}</span>`:''}${p.pair&&Object.keys(p.pair).length?' <button type="button" class="ghost sm" id="pyPairReset">짝 풀기</button>':''}${noG.length?'<small>당일 퇴사처럼 청구하지 않는 사람은 「도급비에서 빼기」를 고르세요. 이번 달 도급비 화면과 엑셀에서만 빠지고, 근태 자료는 그대로 남습니다.</small>':''}</div>`:'';
  document.querySelectorAll('.py-tabs [data-pytab]').forEach(b=>b.classList.toggle('on',b.dataset.pytab===pyTab));
  const W='일월화수목금토';
  /* v274: 가치업을 지운 달의 저장본을 부르면 모든 탭이 비어 저장이 없어진 것처럼 보였음(사용자 12-30) → 저장본은 그대로라고 알리고, 가치업이 없어도 되는 ③④⑤·퇴직금은 세원 파일 값으로 보여 줌 */
  if(!pyG){const M=+pyYm().slice(5),off=pyGOff===pyYm();$('pyPair').innerHTML=`<div class="ml-msg py-nog"><b>${off?`${M}월 저장본은 그대로 있고, 가치업만 지워진 상태입니다.`:'가치업 근무기록이 아직 없습니다.'}</b> ③ 교통비·④ 도급비·⑤ 명세서는 세원 파일(${R.rows.length}명) 값으로 보여 줍니다. ②에 가치업 파일을 넣으면 근태 비교가 나오고, 화성 근무처럼 가치업에만 있는 내용도 반영됩니다.</div>`;
    if(pyTab==='grid'||pyTab==='list'){$('pyOut').innerHTML='<div class="ml-msg">② 가치업 근무기록을 넣으면 날짜별로 근태를 비교합니다.</div>';return}}
  if(pyTab==='grid'){
    const head=pyS.days.map(d=>{const w=new Date(d+'T00:00:00').getDay(),h=R.hol.has(d);return`<th class="${w===0||h?'sun':w===6?'sat':''}">${+d.slice(8)}<small>${W[w]}</small></th>`}).join('');
    $('pyOut').innerHTML=`<p class="py-help">칸 = 가치업 출퇴근으로 계산한 코드 (주1 = 주간 잔업 1, 야1 = 야간 잔업 1, 특7 = 토 특근 7, 휴8 = 일·공휴일 특근 8, 조·정·잔 = 교통비). <span class="py-k ng">빨강</span> 세원 파일과 다름 · <span class="py-k pk">초록</span> 골랐음 · 칸을 누르면 고를 수 있습니다.</p>
    <div class="py-wrap"><table class="py-grid"><thead><tr><th class="nm">이름</th>${head}<th>다름</th></tr></thead><tbody>${R.rows.map((r,ri)=>{let nb=0;const tds=r.cells.map((x,ci)=>{if(!x)return'<td class="e"></td>';const f=pyFinal(x);const b=x.diff.length>0;if(b&&!x.pick)nb++;
      const label=x.c.none?x.c.code:x.c.code+(x.c.tr.length?`<i>${x.c.tr.join('')}</i>`:'');
      return`<td class="${b?(x.pick?'pk':'ng'):x.c.night?'ni':''}" data-pyc="${ri}:${ci}" title="${esc(pyCellTip(x))}">${label}</td>`}).join('');
      return`<tr><td class="nm">${esc(r.name)}${r.g?'':' <small class="ng">가치업 없음</small>'}</td>${tds}<td class="cnt ${nb?'ng':'ok'}">${nb||'✓'}</td></tr>`}).join('')}</tbody></table></div>`}
  else if(pyTab==='list'){
    const L=[];R.rows.forEach((r,ri)=>r.cells.forEach((x,ci)=>{if(x&&x.diff.length)L.push({r,x,ri,ci})}));
    $('pyOut').innerHTML=L.length?`<div class="py-bar"><span>다른 날 ${L.length}건</span><button type="button" class="ghost sm" id="pyAllG">남은 것 모두 기록대로</button><button type="button" class="primary sm" id="pyListX">목록 엑셀 받기</button></div><div class="py-wrap"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>가치업 출퇴근</th><th>세원 파일</th><th>출퇴근으로 계산</th><th>고르기</th></tr></thead><tbody>${L.map(({r,x,ri,ci})=>{const S=x.s,C=x.c,w=new Date(x.d+'T00:00:00').getDay();
      const sv=[...PY_F.filter(f=>S[f]).map(f=>`${f} ${S[f]}`),x.st.length?'교통비 '+x.st.join('/'):'',S.근태?S.근태:''].filter(Boolean).join(', ')||'-';
      const cv=C.none?C.code:[...PY_F.filter(f=>C[f]).map(f=>`${f} ${C[f]}`),C.tr.length?'교통비 '+C.tr.join('/'):''].filter(Boolean).join(', ')||'-';
      const hi=f=>x.diff.includes(f);
      return`<tr class="${x.pick?'done':''}"><td>${+x.d.slice(5,7)}/${+x.d.slice(8)}(${W[w]})</td><td><b>${esc(r.name)}</b></td><td>${x.io?.i?x.io.i.toTimeString().slice(0,5):'-'} ~ ${x.io?.o?x.io.o.toTimeString().slice(0,5):'-'}</td><td>${esc(sv)}</td><td class="${C.none?'':'ng'}">${esc(cv)}<small>${esc(x.diff.filter(f=>f!=='기록').join('·'))} 다름</small></td>
      <td class="py-pick"><button type="button" class="${x.pick==='g'?'on':''}" data-pyp="${esc(x.key)}" data-v="g"${C.none?' disabled':''}>기록대로</button><button type="button" class="${x.pick==='s'?'on':''}" data-pyp="${esc(x.key)}" data-v="s">세원대로</button></td></tr>`}).join('')}</tbody></table></div>`:'<div class="ml-msg">세원 파일과 가치업 기록이 모두 같습니다. 👍</div>'}
  else if(pyTab==='tr'){
    /* v196: 이름순(세원 파일 순서) 말고 입사일순, 화성은 뒤 — 최종본 도급비와 같은 순서 (사용자 12-03) */
    const hd=o=>pyEmp(o.r.name)?.hire_date||'9999',rows=pyTrRows().sort((a,b)=>(+a.hwa)-(+b.hwa)||hd(a).localeCompare(hd(b)));
    /* v195: 빨강은 아직 안 고른 교통비 차이가 있을 때만. 다 골랐으면 초록(세원 원래 숫자는 작게), 세원 파일 합계칸이 날짜 칸과 다르면 주황 글자만 */
    const op=(o,k)=>o.r.cells.filter(x=>x&&!x.pick&&x.diff.includes('교통비')&&x.c.tr.includes(k)!==x.st.includes(k)).length;
    const cell=(k,o)=>{const a=o.c[k],b=o.sd[k],s=o.sf[k],n=o.hwa?0:op(o,k),sm=!o.hwa&&s!==b&&o.r.sum.조출!=null;return`<td class="${n?'ng':!o.hwa&&a!==b?'pk':''}"${n?` title="안 고른 날 ${n}일"`:''}>${a}${a!==b?`<small>세원 ${b}</small>`:''}${sm?`<small class="tr-sm">세원 합계칸 ${s}</small>`:''}</td>`};
    const T=rows.reduce((a,o)=>(a.m+=o.money,a.n+=o.amt,a),{m:0,n:0});
    $('pyOut').innerHTML=`<p class="py-help">맞춘 결과(고른 것 반영)로 센 횟수입니다. 조기·잔업교통비 5,000원, 정시교통비 2,000원. 야간교통비는 평일 야간을 다 한 주마다 100,000원(AB 50,000 + AC 50,000). 한 주는 평일이 3일 이상 들어 있는 달에 셉니다(예: 9/28~30 주는 9월). 공휴일·연차는 빼고 봅니다. 주 칸: ● 야간 ◎ 야간조에 낀 공휴일·연차(교통비 지급) ○ 주간 – 공휴일·연차·유급 · 안 나옴. 주간이 하루도 없으면 1주(무급이 껴도). <span class="pt">주황</span> = 주간 섞임·주 중간 퇴사 주 → 야간 1일 20,000 (조가 바뀐 주는 야간조에 낀 공휴일·연차도 교통비 지급, 결근·무급은 미지급). ⚠ = 유급이 3일 이상 낀 주(여름휴가 등): 10만으로 넣어 두었으니 확인하세요. AC 칸에는 조·정·잔 금액도 더합니다.</p>
    <div class="py-bar"><span>교통비 합계 <b>${T.m.toLocaleString()}원</b> · 야간교통비 합계 <b>${T.n.toLocaleString()}원</b></span><button type="button" class="primary sm" id="pyTrX">교통비 엑셀 받기</button></div>
    <div class="py-wrap"><table class="py-list py-tr"><thead><tr><th rowspan="2">이름</th><th colspan="3">횟수 (빨강 = 안 고른 차이 · 초록 = 골랐음)</th><th rowspan="2">조·정·잔<br>금액</th><th rowspan="2">주별 야간</th><th rowspan="2">만근 주<br><small>+ 일할</small></th><th colspan="2">도급비 칸</th></tr><tr><th>조기</th><th>정시</th><th>잔업</th><th>AB 교통비<br><small>야간 반</small></th><th>AC 교통비<br><small>야간 반+조정잔</small></th></tr></thead><tbody>${rows.map(o=>`<tr><td><b>${esc(o.r.name)}</b>${o.hwa?'<small>화성 · 교통비 없음</small>':''}</td>${cell('조',o)}${cell('정',o)}${cell('잔',o)}<td>${o.money.toLocaleString()}</td><td class="py-wk">${o.wk.map(w=>`<span class="${w.chk?'pt':w.ok?'ok':w.part?'pt':''}" title="${esc(w.k)} 주${w.part?` · ${w.why}: 야간 ${w.n}일 × 20,000`:''}">${w.a.map((v,i)=>v==='n'?'●':w.cr[i]?'◎':v==='h'||v==='l'?'–':v==='-'?'·':'○').join('')}</span>`).join(' ')}</td><td>${o.nw}주${o.wk.filter(w=>w.part).map(w=>`<small class="pt">+ 일할 ${w.n}일 (${esc(w.why)})</small>${w.ask.map(q=>`<label class="py-nwd">${q.set?'':'⚠ '}${+q.d.slice(5,7)}/${+q.d.slice(8)} ${q.v==='h'?'공휴일':q.v==='l'?'연차':'기록 없음'} <select data-pynwd="${esc(o.r.name)}|${q.d}"><option value="1"${q.on?' selected':''}>교통비 지급</option><option value="0"${q.on?'':' selected'}>교통비 미지급</option></select></label>`).join('')}`).join('')}${o.wk.filter(w=>w.chk).map(w=>`<small class="pt">⚠ ${+w.k.slice(5,7)}/${+w.k.slice(8)} 주 유급 ${w.lv}일 — 여름휴가면 확인 (일할 시 ${(w.n*20000).toLocaleString()}원)</small>`).join('')}</td><td>${o.ab.toLocaleString()}</td><td>${o.ac.toLocaleString()}</td></tr>`).join('')}</tbody></table></div>`;
    pyRes.tr=rows}
  else if(pyTab==='sl')pySlipRender();
  else if(pyTab==='rt')pyRtRender();
  else pyDgRender()}
async function pyExport(kind){if(!window.ExcelJS)return alert('엑셀 기능을 불러오지 못했습니다.');const wb=new ExcelJS.Workbook(),W='일월화수목금토',ym=pyS.from.slice(0,7).replace('-','');
  if(kind==='list'){/* v198: 「목록 엑셀 받기」 = 비교 엑셀. 줄마다 세원 기록·가치업 기록·서로 다른 점·고른 것을 글로 (사용자 12-03) */
    const fill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}}),thin={style:'thin',color:{argb:'FF999999'}},B={top:thin,left:thin,bottom:thin,right:thin},t=d=>d?d.toTimeString().slice(0,5):'',trS=a=>(a||[]).join('/');
    const ws=wb.addWorksheet('다른 날 비교',{views:[{state:'frozen',ySplit:2}],pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
    ws.addRow([`${pyS.from} ~ ${pyS.to} 세원 파일과 가치업 기록이 다른 날 · 노란 줄 = 가치업 기록대로 고름, 흰 줄 = 세원대로 고름, 분홍 줄 = 아직 안 고름(세원 값 씀)`]).font={italic:true,color:{argb:'FF64748B'}};
    const hr=ws.addRow(['날짜','이름','가치업 출퇴근','세원 기록','가치업 기록 (출퇴근으로 계산)','서로 다른 점','고른 것']);hr.font={bold:true};hr.eachCell(c=>{c.fill=fill('FFD9E1F2');c.border=B;c.alignment={vertical:'middle',horizontal:'center'}});
    let n=0;pyRes.rows.forEach(r=>r.cells.forEach(x=>{if(!x||!x.diff.length)return;n++;const S=x.s,C=x.c,w=new Date(x.d+'T00:00:00').getDay();
      const sv=[...PY_F.filter(f=>S[f]).map(f=>`${f} ${S[f]}`),x.st.length?'교통비 '+trS(x.st):'',S.근태?'근태 '+S.근태:''].filter(Boolean).join(', ')||'없음';
      const cv=C.none?`${C.code}`:([...PY_F.filter(f=>C[f]).map(f=>`${f} ${C[f]}`),C.tr.length?'교통비 '+trS(C.tr):''].filter(Boolean).join(', ')||'없음');
      const df=x.diff.map(f=>f==='교통비'?`교통비: 세원 ${trS(x.st)||'없음'} / 가치업 ${trS(C.tr)||'없음'}`:f==='기록'?`세원에만 있음 (가치업 ${C.code||'기록 없음'})`:`${f}: 세원 ${S[f]||0} / 가치업 ${C[f]||0}`).join('\n');
      const pk=x.pick==='g'?'가치업 기록대로':x.pick==='s'?'세원대로':'안 고름 (세원 값 씀)';
      const row=ws.addRow([`${+x.d.slice(5,7)}/${+x.d.slice(8)}(${W[w]})`,r.name,x.io?.i||x.io?.o?`${t(x.io?.i)||'-'} ~ ${t(x.io?.o)||'-'}`:'기록 없음',sv,cv,df,pk]);
      row.eachCell({includeEmpty:true},(c,k)=>{c.border=B;c.alignment={vertical:'middle',wrapText:true,horizontal:k<=3||k===7?'center':'left'};if(x.pick!=='s')c.fill=fill(x.pick==='g'?'FFFFF2CC':'FFFDE2E2')});
      row.getCell(6).font={color:{argb:'FFC00000'}};row.getCell(7).font={bold:true}}));
    if(!n)ws.addRow(['','세원 파일과 가치업 기록이 모두 같습니다.']);
    [11,10,15,30,30,34,18].forEach((v,k)=>ws.getColumn(k+1).width=v)}
  else{renderPayView();const ws=wb.addWorksheet('교통비');ws.addRow(['이름','조기','정시','잔업','조·정·잔 금액','야간 만근 주','AB 교통비(야간 반)','AC 교통비(야간 반+조정잔)','일할한 주']);(pyRes.tr||[]).forEach(o=>ws.addRow([o.r.name,o.c.조,o.c.정,o.c.잔,o.money,o.nw,o.ab,o.ac,[...o.wk.filter(w=>w.part).map(w=>`${w.k} 주 ${w.why} 야간 ${w.n}일`),...o.wk.filter(w=>w.chk).map(w=>`${w.k} 주 유급 ${w.lv}일 확인`)].join(', ')]));ws.getRow(1).font={bold:true};ws.columns.forEach(c=>c.width=13)}
  const buf=await wb.xlsx.writeBuffer();const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf]));a.download=`세원_${ym}_${kind==='list'?'다른 날 비교':'교통비'}.xlsx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),4000)}
async function pyLoadS(f){if(!f)return;pyMsg('세원 파일을 읽는 중…');try{pyS=pyParseS(await pyRows(f));pyS.file=f.name;$('pyNameS').textContent=`✓ ${f.name} · ${pyS.ppl.length}명`;pyMsg('')}catch(e){pyMsg(e.message||String(e),true)}renderPayView()}
async function pyLoadG(files,shared){files=[...(files||[])];if(!files.length)return;pyMsg('가치업 기록을 읽는 중…');
  try{const all=files;files=await gcuPick(files,'py');if(!files.length){if(!shared)await gcuAdd(all,'세원','py');throw new Error(`넣은 가치업 파일(${all.map(f=>f.name).join(', ')})에 세원 사람이 없습니다. 삼우·대한전선 화면에 들어가면 그 파일을 자동으로 씁니다.`)}
    const neu=new Map();let n=0;for(const f of files)n+=pyParseG(await pyRows(f),neu);if(!n)throw new Error('가치업 근무기록 모양이 아닙니다. (날짜·이름·출근·퇴근 칸이 있어야 합니다)');
    // v271: 저절로 넣는 것(shared)은 화면이 비어 있을 때만. 읽는 사이에 저장된 달을 불러왔거나 지웠으면 그쪽을 그대로 둠
    if(shared){if(pyG||pyGOff===pyYm()){pyMsg('');renderPayView();return}pyG=neu}
    else{const had=!!pyG,c=had?pyGCompare(pyG,neu):null;let ch=null;
      if(c&&(c.diff.length||c.gone.length)){pyMsg('');ch=await pyGAsk(c);if(!ch){const o=all.filter(f=>!files.includes(f));if(o.length)await gcuAdd(o,'세원','py');pyMsg('새로 고른 가치업은 넣지 않았습니다. 예전 것 그대로입니다.');renderPayView();return}}
      pyG=had?pyGMerge(pyG,neu,c,ch):neu;pyGOff=null;pyGKeep=null;if(!had||ch?.drop)await gcuDropSewon();await gcuAdd(all,'세원','py')}
    $('pyNameG').textContent=shared?gcuLabel(files,pyG.size):`✓ ${files.map(f=>f.name).join(', ')} · ${pyG.size}명`+gcuOther(all,files);pyMsg('')}
  catch(e){pyMsg(e.message||String(e),true)}renderPayView()}
/* v271: 가치업 지우기 · 다시 넣을 때 다른 날 고르기 (사용자 12-29 「지우는게 없어」「중간저장되서 자꾸 덮어씌워져」)
   pyGOff = 가치업을 지운 달(그 달에는 모아 둔 파일을 저절로 다시 넣지 않음, 저장본에는 gDel). pyGKeep = 지우기 전 계산값(dgsum) — 새 가치업을 넣을 때까지 그대로 둠 */
let pyGOff=null,pyGKeep=null;const PY_NAMEG0='눌러서 고르거나 끌어다 놓기 (여러 개 가능)';
const pyIoKey=x=>x?`${x.i?+x.i:''}~${x.o?+x.o:''}`:'';
function pyGCompare(old,neu){const ds=[];neu.forEach(g=>Object.keys(g.days).forEach(d=>ds.push(d)));ds.sort();const a=ds[0],b=ds[ds.length-1],diff=[],gone=[];let add=0;
  neu.forEach((g,nm)=>{const o=old.get(nm);Object.keys(g.days).forEach(d=>{if(!o||!(d in o.days))add++;else if(pyIoKey(o.days[d])!==pyIoKey(g.days[d]))diff.push({nm,d,o:o.days[d],n:g.days[d]})})});
  old.forEach((g,nm)=>Object.keys(g.days).forEach(d=>{if(d>=a&&d<=b&&!(neu.get(nm)&&d in neu.get(nm).days))gone.push({nm,d,o:g.days[d]})}));
  const by=(x,y)=>x.d.localeCompare(y.d)||x.nm.localeCompare(y.nm);return{diff:diff.sort(by),gone:gone.sort(by),add,a,b}}
/* ch = {keep:Set(예전 것 그대로 둘 '이름|날짜'), drop:새 파일에 없는 예전 날 지우기}. 없으면 겹치는 날이 모두 같다는 뜻 */
function pyGMerge(old,neu,c,ch){const m=new Map();m.raw=new Map();const keep=ch?.keep||new Set(),gone=new Set(ch?.drop?c.gone.map(x=>x.nm+'|'+x.d):[]);
  const put=(src,ok)=>src.forEach((g,nm)=>{const ds=Object.keys(g.days).filter(d=>ok(nm,d));if(!ds.length)return;const t=m.get(nm)||{...g,days:{}},R=src.raw?.get(nm);if(g.hwa)t.hwa=true;m.set(nm,t);
    ds.forEach(d=>{t.days[d]=g.days[d];const rw=R?.rows.get(d);if(rw){const q=m.raw.get(nm)||{H:R.H,sheet:R.sheet,rows:new Map()};q.rows.set(d,rw);m.raw.set(nm,q)}})});
  put(old,(nm,d)=>!gone.has(nm+'|'+d)&&!(neu.get(nm)&&d in neu.get(nm).days&&!keep.has(nm+'|'+d)));put(neu,(nm,d)=>!keep.has(nm+'|'+d));return m}
function pyGAsk(c){return new Promise(ok=>{const hm=t=>t?`${String(t.getHours()).padStart(2,'0')}:${String(t.getMinutes()).padStart(2,'0')}`:'-',io=x=>`${hm(x.i)} ~ ${hm(x.o)}`,md=d=>`${+d.slice(5,7)}/${+d.slice(8)}`;
  const el=document.createElement('dialog');el.className='pyg-dlg';const names=[...new Set(c.gone.map(x=>x.nm))];
  el.innerHTML=`<h3>지금 있는 가치업과 다른 곳이 있습니다</h3><p>새 파일 ${md(c.a)} ~ ${md(c.b)}${c.add?` · 새로 더해지는 날 ${c.add}건`:''}. 고른 것만 바뀝니다.</p>
  ${c.diff.length?`<div class="pyg-h"><b>출퇴근이 다른 날 ${c.diff.length}건</b><button type="button" class="ghost sm" data-all="n">모두 새 파일로</button><button type="button" class="ghost sm" data-all="o">모두 예전 그대로</button></div>
  <div class="pyg-l"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>예전</th><th>새 파일</th></tr></thead><tbody>${c.diff.map((x,i)=>`<tr><td>${md(x.d)}</td><td>${esc(x.nm)}</td><td><label><input type="radio" name="pyg${i}" value="o"> ${io(x.o)}</label></td><td><label><input type="radio" name="pyg${i}" value="n"> ${io(x.n)}</label></td></tr>`).join('')}</tbody></table></div>`:''}
  ${c.gone.length?`<label class="pyg-g"><input type="checkbox" id="pygDrop"> <span>새 파일에 없는 예전 기록 ${c.gone.length}건도 지우기<small>${esc(names.slice(0,6).join(', '))}${names.length>6?` 외 ${names.length-6}명`:''} · 체크하지 않으면 그대로 둡니다</small></span></label>`:''}
  <p class="pyg-e bad" hidden></p><div class="pyg-b"><button type="button" class="ghost" data-x>취소 (안 넣기)</button><button type="button" class="primary" data-go>고른 대로 넣기</button></div>`;
  let res=null;const done=v=>{res=v;el.close()};el.addEventListener('close',()=>{el.remove();ok(res)});
  el.addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;if(t.dataset.all)el.querySelectorAll(`input[type=radio][value=${t.dataset.all}]`).forEach(r=>r.checked=true);
    else if('x' in t.dataset)done(null);
    else if('go' in t.dataset){const keep=new Set();let left=0;c.diff.forEach((x,i)=>{const v=el.querySelector(`input[name=pyg${i}]:checked`)?.value;if(!v)left++;else if(v==='o')keep.add((x.k||x.nm)+'|'+x.d)});
      if(left){const m=el.querySelector('.pyg-e');m.hidden=false;m.textContent=`아직 안 고른 날이 ${left}건 있습니다.`;return}done({keep,drop:!!el.querySelector('#pygDrop')?.checked})}});
  document.body.appendChild(el);el.showModal()})}
/* 이 기기에 모아 둔 가치업 파일 중 세원 것만 뺌 (삼우·대한전선 등 다른 회사 파일은 그대로) */
async function gcuDropSewon(){await gcuLoad();if(!GCU.files)return;const rest=[];for(const f of GCU.files)if(!(await gcuIsSewon(f)))rest.push(f);if(rest.length===GCU.files.length)return;
  if(!rest.length){gcuClear();return}GCU.files=rest;/* ver는 그대로: 다른 회사 화면이 이미 넣은 파일을 다시 넣지 않게 */
  const rec=[];for(const f of rest)rec.push({name:f.name,type:f.type,lm:f.lastModified,buf:await f.arrayBuffer()});await gcuIdb('put',{files:rec,from:GCU.from,at:GCU.at})}
/* 가치업 지우기: 화면 + 이 기기에 모아 둔 세원 파일 + 그 달 중간저장본의 가치업(g)만. 세원 파일·고른 것·직접 고친 값·계산해 둔 급여(dgsum)·지난 급여(erp_pay_hist)는 안 건드림 */
let pyDelBusy=false;
async function pyDelG(){if(pyDelBusy)return;const ym=pyYm(),M=ym?+ym.slice(5)+'월 ':'',key=PY_SITE+'|'+ym;
  if(ym&&(pySaved===null||pySavedErr)){pyMsg('저장 목록을 아직 못 불러왔습니다. 잠시 뒤 다시 눌러 주세요.',true);return}
  const sv=!!ym&&pySaved.some(x=>x.ym===ym);if(!pyG&&!sv)return;
  if(!confirm(`${M}가치업 자료를 지울까요?${sv?`\n중간저장된 ${M}가치업도 같이 지워집니다.`:''}\n\n세원 파일, 골라 둔 것, 직접 고친 급여 값, 다른 달, 다른 회사는 그대로 둡니다.\n지운 가치업은 되돌릴 수 없어 파일을 다시 넣어야 합니다.`))return;
  pyDelBusy=true;clearTimeout(AUTO.t.py);
  try{pyMsg('가치업을 지우는 중…');if(pySaving)await pySaving.catch(()=>{});clearTimeout(AUTO.t.py);let sum=null;
    if(sv){const {data,error}=await sb.from('erp_pay_months').select('data').eq('site',PY_SITE).eq('ym',ym).maybeSingle();if(error)throw error;
      if(data){const at=new Date().toISOString(),D=data.data||{};sum=D.dgsum||null;const u=await sb.from('erp_pay_months').update({data:{...D,g:null,nameG:'',gDel:true},saved_by:myAccount?.name||null,saved_at:at}).eq('site',PY_SITE).eq('ym',ym).select('ym');if(u.error)throw u.error;if(!u.data?.length)throw new Error('저장본을 고칠 권한이 없습니다');if(AUTO.own.has(key))AUTO.at[key]=at}}
    if(!sum&&pyG&&pyS){pyCompute();sum=pyDgSum()}
    pyG=null;pyGOff=ym;pyGKeep=sum?{ym,sum}:null;$('pyNameG').textContent=PY_NAMEG0;await gcuDropSewon();pySaved=null;pyMsg(`✓ ${M}가치업 자료를 지웠습니다. 새 파일을 ②에 넣어 주세요.`)}
  catch(e){pyMsg('가치업을 지우지 못했습니다: '+(e.message||e),true)}finally{pyDelBusy=false}renderPayView()}
$('pyDelG').onclick=pyDelG;
$('pyFileS').onchange=e=>{pyLoadS(e.target.files[0]);e.target.value=''};
$('pyFileG').onchange=e=>{pyLoadG(e.target.files);e.target.value=''};
['pyDropS','pyDropG'].forEach(id=>{const el=$(id);el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('over')});el.addEventListener('dragleave',()=>el.classList.remove('over'));el.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();el.classList.remove('over');id==='pyDropS'?pyLoadS(e.dataTransfer.files[0]):pyLoadG(e.dataTransfer.files)})});
['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(currentTab==='급여'&&e.dataTransfer?.types?.includes('Files'))e.preventDefault()}));
function pySetPick(key,v){const p=pyPref();p.dec=p.dec||{};if(!v||p.dec[key]===v)delete p.dec[key];else p.dec[key]=v;pySavePref(p);renderPayView()}
$('payView').addEventListener('click',e=>{const t=e.target.closest('button,td[data-pyc]');if(!t)return;
  if(t.dataset.pytab){pyTab=t.dataset.pytab;if(pyTab==='rt')[pyRtCache,pyRtHist].forEach(o=>Object.keys(o).forEach(k=>delete o[k]));renderPayView()}
  else if(t.dataset.pyp)pySetPick(t.dataset.pyp,t.dataset.v);
  else if(t.dataset.pyc){const[ri,ci]=t.dataset.pyc.split(':').map(Number);const x=pyRes.rows[ri].cells[ci];if(!x||!x.diff.length)return;
    const v=prompt(`${pyRes.rows[ri].name} ${x.d}\n${pyCellTip(x)}\n\n1 = 기록대로, 2 = 세원대로, 0 = 고르기 취소`,x.pick==='s'?'2':x.pick==='g'?'1':'');if(v==null)return;pySetPick(x.key,v.trim()==='1'?'g':v.trim()==='2'?'s':'')}
  else if(t.id==='pyAllG'){const p=pyPref();p.dec=p.dec||{};pyRes.rows.forEach(r=>r.cells.forEach(x=>{if(x&&x.diff.length&&!x.pick&&!x.c.none)p.dec[x.key]='g'}));pySavePref(p);renderPayView()}
  else if(t.id==='pyListX')pyExport('list').catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)));
  else if(t.dataset.pysx)pyExportS(t.dataset.pysx).catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)));
  else if(t.id==='pyTrX')pyExport('tr').catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)));
  else if(t.id==='pyPairReset'){const p=pyPref();p.pair={};pySavePref(p);renderPayView()}
  else if(t.id==='pyHolEdit'){const p=pyPref(),cur=[...(p.hol||PY_HOL)].filter(d=>d>=pyS.from&&d<=pyS.to);const v=prompt(`이 기간 공휴일 (쉼표로 구분, 예 ${pyS.from.slice(0,8)}24)`,cur.join(', '));if(v==null)return;const keep=(p.hol||PY_HOL).filter(d=>d<pyS.from||d>pyS.to);const add=(v.match(/\d{4}-\d{2}-\d{2}/g)||[]);p.hol=[...new Set([...keep,...add])].sort();pySavePref(p);renderPayView()}});
$('payView').addEventListener('change',e=>{const t=e.target;const p=pyPref();
  if(t.id==='pyJung'){p.jung=t.value;pySavePref(p);renderPayView()}
  else if(t.dataset.pytrd){p.trd=p.trd||{};if(t.value)p.trd[t.dataset.pytrd]=t.value;else delete p.trd[t.dataset.pytrd];pySavePref(p);renderPayView()}
  else if(t.dataset.pynwd){p.nwd=p.nwd||{};p.nwd[t.dataset.pynwd]=+t.value;pySavePref(p);renderPayView()}
  else if(t.dataset.pypair!==undefined){const n=t.dataset.pypair,ym=pyYm(),out=t.value===PY_OUT;p.pair=p.pair||{};p.mon=p.mon||{};const M=p.mon[ym]=p.mon[ym]||{};
    if(out)(M[n]=M[n]||{}).out=true;else{if(M[n])delete M[n].out;if(t.value)p.pair[n]=t.value;else if(!pyRes.rows.find(r=>r.name===n)?.g)delete p.pair[n]}
    pySavePref(p);renderPayView()}});
// v109: ④ 도급비(생산직) — 맞춘 근태(②에서 고른 결과)·교통비(③)·ERP 시급으로 「2026년 MM월 도급비(생산직)-(주)가나안산업」 엑셀 만들기
// 수식은 9·10월 실제 파일과 같음(9월 청구서 시간으로 다시 계산하면 36명·합계 124,129,230원 일치). 사람별 설정(직책시급·국민연금 제외·관리비 제외·시급 고침)은 기기에 저장
const DG_R={hp:0.03595,np:0.0475,ia:0.0112,ei:0.0115,lt:0.1314,fee:0.02625,day:0.05};
const xr=(v,d=0)=>{const m=10**(-d);return Math.sign(v)*Math.round(Math.abs(v)/m+1e-9)*m}; // 엑셀 ROUND(사사오입)
function pyEmp(name){return(typeof employees!=='undefined'?employees:[]).find(e=>pyName(e.name)===name&&siteOf(e)==='세원')}
function pyBaseHours(r,emp){const y=+pyS.from.slice(0,4),m=+pyS.from.slice(5,7)-1,last=new Date(y,m+1,0).getDate(),hol=pyRes.hol;
  // 9월 청구서로 맞춘 규칙: 만근 인정일 = 그달 날수 − 토요일(9월 26일). 인정일 = 일한 날·연차·유급·공휴일 + 주휴(일요일, 그 주에 결근·무급·입사 전·퇴사 후가 있으면 없음)
  const hire=emp?.hire_date||'',term=emp?.termination_date||'',kt=new Map();r.cells.forEach(x=>{if(x)kt.set(x.d,x.pick==='g'&&!x.c.none?'':x.s.근태||'')}); // 「기록대로」 고른 날은 출근으로 봄
  let full=0,miss=0,work=0,why=[];const lostD=new Set(),out=k=>(hire&&k<hire)||(term&&k>term);
  for(let d=1;d<=last;d++){const dt=new Date(y,m,d),w=dt.getDay(),k=pyYmd(dt);if(w===6)continue;full++;
    if(w===0){let lost=false;for(let j=1;j<=6;j++){const q=new Date(y,m,d-j),qk=pyYmd(q);if(q.getDay()===6||hol.has(qk))continue;if(out(qk)||/(결근|무급|무휴)/.test(kt.get(qk)||''))lost=true}
      if(out(k))lost=true;if(lost){miss++;lostD.add(d);why.push(`${m+1}/${d} 주휴`)}continue}
    if(out(k)){miss++;lostD.add(d);why.push(`${m+1}/${d} ${hire&&k<hire?'입사 전':'퇴사 후'}`);continue}
    if(!hol.has(k)&&/(결근|무급|무휴)/.test(kt.get(k)||'')){miss++;lostD.add(d);why.push(`${m+1}/${d} ${(kt.get(k).match(/결근|무급|무휴/)||[''])[0]}`);continue}
    work++}
  const rec=full-miss,half=rec*2>=full,I=half?209-8*miss:8*rec; // v254: 반 이하로 다닌 달도 주휴(일요일)를 셈 — 11/1~6 = 48시간, 3/1~13 = 96시간 (25~26년 실제 도급비 반 이하 67명 중 66명 일치. 딱 반(13/26일)은 105시간)
  return{I,full,miss,work,lostD,why:miss?`인정 ${rec}일/${full}일, 빠진 날 ${miss}일(${why.join(', ')}) → ${half?'209 − 8×'+miss:'8 × '+rec+'일'}`:'만근 209'}}
function pyPrevWage(nm,ym){const y=ymAdd(ym,-1);if(!(y in pyRtCache))pyRtLoad([y]);return pyRtHist[y]?.sum?.[nm]?.G||pyRtCache[y]?.[nm]?.G||null}
/* v276: 도급비 부서명 = 세원 「N월 가나안」 파일에 적힌 부서명 그대로 (사용자 12-30). 파일은 사람마다 B열에 이름·사번·I0007·51·1031·「가공생산부」 순서 → 이름 아래에서 번호가 아닌 마지막 글자.
   저장본에도 파일 원래 줄(sheet.rows)이 있어 다시 안 올려도 됨. 파일에 부서가 없는 사람만 직원정보 부서 */
function pyDeptS(name){const p=pyS?.ppl?.find(x=>x.name===name),R=pyS?.sheet?.rows,i=p?.at?.근태;if(!R||i==null)return'';let v='';
  for(let j=i+1;j<Math.min(i+9,R.length);j++){const w=R[j]||[];if(String(w[2]??'').trim()==='근태')break;const t=String(w[1]??'').replace(/\s+/g,' ').trim();if(t&&!/^[A-Za-z]?\d+$/.test(t))v=t}return v}
const pyHwa=o=>/화성/.test((o.dept||'')+' '+(o.emp?.department||''))?1:0; // 화성은 맨 아래(v128) — 세원 파일이나 직원정보 어느 쪽이든
function pyDgRows(){const P=pyPref(),ym=pyS.from.slice(0,7),per=P.per||{},mon=(P.mon||{})[ym]||{},tr=new Map(pyTrRows().map(o=>[o.r.name,o]));
  return pyRes.rows.map((r,i)=>{const emp=pyEmp(r.name),pp=per[r.name]||{},mm=mon[r.name]||{},t=tr.get(r.name);
    const h={N:0,O:0,P:0,Q:0,M:0};r.cells.forEach(x=>{const f=pyFinal(x);if(!f)return;h.N+=f.잔업||0;h.O+=f.특근||0;h.P+=f.특근잔업||0;h.Q+=f.심야||0;h.M-=f.시간공제||0});
    const bh=pyBaseHours(r,emp);const G=+(pp.wage||emp?.hourly_wage||0),H=+(pp.pos||0),I=mm.I!=null&&mm.I!==''?+mm.I:bh.I;
    // v159: 1월에 한꺼번에 주는 연차수당은 작년(12월) 시급으로(25·26년 1월 실제 파일 확인, 사용자 12-02). 12월 값=중간저장·도급비 파일, 없으면 칸에 직접
    const jan=ym.slice(5)==='01',pv=jan?pyPrevWage(r.name,ym):null,UG=mm.UG!=null&&mm.UG!==''?+mm.UG:(jan&&pv?pv:G),UGsrc=mm.UG!=null&&mm.UG!==''?'직접':(jan?(pv?'작년 12월':'12월 값 없음'):'');
    const U=UG*8*(+mm.U||0),R=+mm.R||0,AD=xr((G+H)*R*1.5)+(+mm.ADx||0),AE=+mm.AE||0,AB=t?t.ab:0,AC=t?t.ac:0;
    const T=G*I,V=-G*h.M,W=G*h.N*1.5,X=G*h.O*1.5,Y=G*h.P*2,Z=G*h.Q*0.5,AA=xr((I+(h.N+h.O)*1.5+h.P*2)*H,-1);
    const AF=xr(T+U+V+W+X+Y+Z+AA+AB+AC+AD+AE,-1),AJ=AF*DG_R.hp,AK=pp.noNP?0:AF*DG_R.np,AL=AF*DG_R.ia,AM=AF*DG_R.ei,AN=AJ*DG_R.lt,AO=xr(AJ+AK+AL+AM+AN,-1);
    const AQ=pp.noFee?0:xr(AF*DG_R.fee,-1),AR=AQ,AU=xr(AQ+AR,-1),AW=xr(AF+AO+AU,-1);
    return{UG,UGsrc,jan,i,r,emp,pp,mm,bh,dept:pp.dept||pyDeptS(r.name)||emp?.department||'',gubun:pp.gubun||'',hire:emp?.hire_date||'',term:emp?.termination_date||'',G,H,I,J:(r.sum.결근||0)+(r.sum.무급||0),L:r.sum.년차||0,...h,R,T,U,V,W,X,Y,Z,AA,AB,AC,AD,AE,AF,AJ,AK,AL,AM,AN,AO,AQ,AR,AU,AW,Udays:+mm.U||0,noWage:!G}})}
// v279: 도급비에서 빼기로 고른 사람(그 달만). pyDgRows는 명세서·퇴직금·중간저장도 쓰므로 그대로 두고, ④ 화면과 도급비 엑셀만 pyDgBill을 씀
const PY_OUT='__out';
function pyOutSet(){const m=(pyPref().mon||{})[pyYm()]||{};return new Set((pyRes?.rows||[]).map(r=>r.name).filter(n=>m[n]?.out))}
const pyDgBill=()=>pyDgRows().filter(o=>!o.mm.out);
function pyDgExtra(){const P=pyPref(),ym=pyS.from.slice(0,7),x=((P.mon||{})[ym]||{})._||{};const end=pyS.to>pyS.from?new Date(+pyS.from.slice(0,4),+pyS.from.slice(5,7),0):null;
  return{daily:+x.daily||0,retire:(x.retire||[]).concat(pyRtAuto().filter(r=>!pyOutSet().has(r.name))),retireMan:x.retire||[],date:x.date||(end?pyYmd(end):pyS.to)}}
function pyDgSave(fn){const P=pyPref(),ym=pyS.from.slice(0,7);P.per=P.per||{};P.mon=P.mon||{};P.mon[ym]=P.mon[ym]||{};fn(P,ym);pySavePref(P);renderPayView()}
const won=n=>Math.round(n).toLocaleString('ko-KR');
function pyDgRender(){const rows=pyDgBill(),outs=[...pyOutSet()],X=pyDgExtra(),M=+pyS.from.slice(5,7),outRt=outs.length?pyRtAuto().filter(r=>outs.includes(r.name)):[];
  const sum=k=>rows.reduce((a,o)=>a+(o[k]||0),0),dAF=X.daily,dAU=xr(dAF*DG_R.day,-1),dAW=xr(dAF+dAU,-1),tot=sum('AW')+dAW,ret=X.retire.reduce((a,x)=>a+(+x.amt||0),0),all=tot+ret;
  const noW=rows.filter(o=>o.noWage).length;
  $('pyOut').innerHTML=`<p class="py-help">②에서 고른 근태와 ③ 교통비, ERP 직원 정보의 시급으로 계산합니다. 부서는 세원 파일에 적힌 부서명입니다(파일에 없으면 직원 정보 부서). <b>노란 칸</b>은 고칠 수 있고 이 기기에 저장됩니다(직책시급·국민연금 제외·관리비 제외는 다음 달에도 그대로). 기본시간: 만근 209, 반 넘게 다녔으면 빠진 날마다 8시간 빼고, 반 이하면 8시간 × 다닌 날.</p>
  ${noW?`<div class="ml-msg bad">시급이 없는 사람 ${noW}명 — ERP 직원 정보에 시급을 넣거나 아래 표의 시급 칸에 적어 주세요.</div>`:''}
  ${outs.length?`<div class="ml-msg dg-out"><b>도급비에서 뺀 사람 ${outs.length}명</b> ${outs.map(n=>`<span>${esc(n)} <button type="button" class="ghost sm" data-dgback="${esc(n)}">다시 넣기</button></span>`).join('')}${outRt.length?`<b class="ng">퇴직금도 빠짐: ${outRt.map(r=>`${esc(r.name)} ${won(r.amt)}원`).join(', ')}</b>`:''}</div>`:''}
  <div class="py-sum dg-sum"><div><span>직원 도급비</span><b>${won(sum('AW'))}</b></div><div><span>일용직</span><b>${won(dAW)}</b></div><div><span>퇴직금</span><b>${won(ret)}</b></div><div><span>도급비 합계</span><b>${won(all)}</b></div><div><span>부가세 10%</span><b>${won(all*0.1)}</b></div><div><span>총액</span><b class="ok">${won(all*1.1)}</b></div></div>
  <div class="py-bar"><label>일용직 직접비 <input type="number" class="dg-in" data-dgx="daily" value="${X.daily||''}" placeholder="0"></label><label>표지 날짜 <input type="date" class="dg-in" data-dgx="date" value="${esc(X.date)}"></label><button type="button" class="ghost sm" id="dgRetAdd">퇴직금 줄 더하기</button>${X.retire.filter(r=>r.auto).map(r=>`<span class="dg-ret">퇴직금 ${esc(r.name)} ${won(r.amt)}</span>`).join('')}${X.retireMan.map((x,k)=>`<span class="dg-ret"><input class="dg-in" data-dgr="${k}" data-f="name" value="${esc(x.name||'')}" placeholder="이름" size="5"><input type="number" class="dg-in" data-dgr="${k}" data-f="amt" value="${x.amt||''}" placeholder="퇴직금"><button type="button" class="ghost sm" data-dgrdel="${k}">✕</button></span>`).join('')}<button type="button" class="primary" id="dgDown">${M}월 도급비 엑셀 받기</button></div>
  <div class="py-wrap"><table class="py-list dg-t"><thead><tr><th>이름</th><th>부서</th><th>시급</th><th>직책<br>시급</th><th>국민<br>제외</th><th>관리비<br>제외</th><th>기본<br>시간</th><th>지각<br>조퇴</th><th>연장</th><th>휴일</th><th>휴일<br>연장</th><th>심야</th><th>연차<br>미사용일</th><th>소급<br>시간</th><th>소급<br>더하기</th><th>기타<br>수당</th><th>기본급</th><th>연장·휴일·심야</th><th>직책</th><th>기능수당<br>AB</th><th>교통비<br>AC</th><th>직접비계</th><th>복리후생</th><th>관리비+이윤</th><th>도급비</th></tr></thead><tbody>${rows.map(o=>{const n=esc(o.r.name);return`<tr><td><b>${n}</b></td><td>${esc(o.dept)}</td>
    <td><input type="number" class="dg-in${o.noWage?' bad':''}" data-dgp="${n}" data-f="wage" value="${o.pp.wage||''}" placeholder="${o.emp?.hourly_wage||'없음'}"></td><td><input type="number" class="dg-in" data-dgp="${n}" data-f="pos" value="${o.pp.pos||''}" placeholder="0"></td>
    <td><input type="checkbox" data-dgp="${n}" data-f="noNP"${o.pp.noNP?' checked':''}></td><td><input type="checkbox" data-dgp="${n}" data-f="noFee"${o.pp.noFee?' checked':''}></td>
    <td><input type="number" class="dg-in" data-dgm="${n}" data-f="I" value="${o.mm.I??''}" placeholder="${o.bh.I}" title="${esc(o.bh.why)}"></td><td>${o.M||''}</td><td>${o.N||''}</td><td>${o.O||''}</td><td>${o.P||''}</td><td>${o.Q||''}</td>
    <td><input type="number" class="dg-in" data-dgm="${n}" data-f="U" value="${o.mm.U||''}">${o.jan&&o.mm.U?`<small class="${o.UGsrc==='12월 값 없음'?'ng':''}">작년 시급 <input type="number" class="dg-in sm" data-dgm="${n}" data-f="UG" value="${o.mm.UG??''}" placeholder="${o.UG}" title="${esc(o.UGsrc)}"></small>`:''}</td><td><input type="number" step="0.5" class="dg-in" data-dgm="${n}" data-f="R" value="${o.mm.R||''}"></td><td><input type="number" class="dg-in" data-dgm="${n}" data-f="ADx" value="${o.mm.ADx||''}"></td><td><input type="number" class="dg-in" data-dgm="${n}" data-f="AE" value="${o.mm.AE||''}"></td>
    <td>${won(o.T)}</td><td>${won(o.W+o.X+o.Y+o.Z)}</td><td>${o.AA?won(o.AA):''}</td><td>${won(o.AB)}</td><td>${won(o.AC)}</td><td><b>${won(o.AF)}</b></td><td>${won(o.AO)}</td><td>${won(o.AU)}</td><td><b>${won(o.AW)}</b></td></tr>`}).join('')}</tbody>
    <tfoot><tr><td colspan="16">직원 ${rows.length}명 합계</td><td>${won(sum('T'))}</td><td>${won(sum('W')+sum('X')+sum('Y')+sum('Z'))}</td><td>${won(sum('AA'))}</td><td>${won(sum('AB'))}</td><td>${won(sum('AC'))}</td><td>${won(sum('AF'))}</td><td>${won(sum('AO'))}</td><td>${won(sum('AU'))}</td><td>${won(sum('AW'))}</td></tr></tfoot></table></div>`}
$('payView').addEventListener('change',e=>{const t=e.target;if(!t.closest('.dg-t,.py-bar'))return;const v=t.type==='checkbox'?t.checked:t.value;
  if(t.dataset.dgp)pyDgSave(P=>{const p=P.per[t.dataset.dgp]=P.per[t.dataset.dgp]||{};if(v===''||v===false)delete p[t.dataset.f];else p[t.dataset.f]=t.type==='number'?+v:v});
  else if(t.dataset.dgm)pyDgSave((P,ym)=>{const p=P.mon[ym][t.dataset.dgm]=P.mon[ym][t.dataset.dgm]||{};if(v==='')delete p[t.dataset.f];else p[t.dataset.f]=+v});
  else if(t.dataset.dgx)pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{};x[t.dataset.dgx]=t.type==='number'?+v:v});
  else if(t.dataset.dgr)pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{};x.retire=x.retire||[];x.retire[+t.dataset.dgr][t.dataset.f]=t.dataset.f==='amt'?+v:v})});
$('payView').addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;
  if(t.id==='dgRetAdd')pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{};(x.retire=x.retire||[]).push({name:'',amt:0})});
  else if(t.dataset.dgrdel!=null)pyDgSave((P,ym)=>{const x=P.mon[ym]._||{};(x.retire||[]).splice(+t.dataset.dgrdel,1)});
  else if(t.dataset.dgback!=null)pyDgSave((P,ym)=>{const m=P.mon[ym][t.dataset.dgback];if(m)delete m.out});
  else if(t.id==='dgDown')pyDgExcel().catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)))});
// ----- 엑셀 -----
// v111: 최종본 「YYYY년 MM월 도급비(생산직)」 = 실제 10월 파일에서 이름·숫자를 지운 틀(public/tpl/sewon-dogeupbi.xlsx)에 그달 값만 채움.
// 서식·수식·글상자·숨김 칸은 틀 그대로. 수식 값은 미리 계산해 넣고(v112), 엑셀이 열 때도 다시 계산(fullCalcOnLoad). 근태표 4장 × 10명 = 40명, 41명부터는 v274 pyDgMoreSheets가 근태표4·5를 더함(청구내역서 60줄까지).
let pyZipP=null;
function pyZipLib(){if(window.JSZip)return Promise.resolve();if(!pyZipP)pyZipP=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';s.onload=ok;s.onerror=()=>{pyZipP=null;no(new Error('엑셀 만들기 기능을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'))};document.head.appendChild(s)});return pyZipP}
const xlCol=n=>{let s='';n++;while(n){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=(n-m-1)/26}return s};
const xlIdx=c=>{let n=0;for(const ch of c)n=n*26+ch.charCodeAt(0)-64;return n-1};
const xlSerial=ymd=>{if(!ymd)return null;const[y,m,d]=ymd.slice(0,10).split('-').map(Number);return(Date.UTC(y,m-1,d)-Date.UTC(1899,11,30))/864e5};
class PyXS{constructor(xml){this.d=new DOMParser().parseFromString(xml,'application/xml');this.ns=this.d.documentElement.namespaceURI;this.sd=this.d.getElementsByTagNameNS(this.ns,'sheetData')[0];this.rows=new Map();[...this.sd.children].forEach(r=>this.rows.set(+r.getAttribute('r'),r))}
  el(t){return this.d.createElementNS(this.ns,t)}
  row(n){let r=this.rows.get(n);if(r)return r;r=this.el('row');r.setAttribute('r',n);let af=null,ak=1e9;this.rows.forEach((v,k)=>{if(k>n&&k<ak){ak=k;af=v}});this.sd.insertBefore(r,af);this.rows.set(n,r);return r}
  cell(ref){const m=ref.match(/^([A-Z]+)(\d+)$/),rw=this.row(+m[2]),ci=xlIdx(m[1]);let af=null;for(const c of rw.children){const cr=c.getAttribute('r');if(cr===ref)return c;if(!af&&xlIdx(cr.replace(/\d+/g,''))>ci)af=c}const c=this.el('c');c.setAttribute('r',ref);rw.insertBefore(c,af);return c}
  s(ref){return this.cell(ref).getAttribute('s')}
  clear(ref){const c=this.cell(ref);while(c.firstChild)c.removeChild(c.firstChild);c.removeAttribute('t')}
  set(ref,v,f){const c=this.cell(ref);this.clear(ref);if(f){const fe=this.el('f');fe.textContent=f;c.appendChild(fe)}
    if(v==null||v===''){if(f){c.appendChild(this.el('v'))}return}
    if(typeof v==='number'&&isFinite(v)){const ve=this.el('v');ve.textContent=String(v);c.appendChild(ve)}
    else if(f){c.setAttribute('t','str');const ve=this.el('v');ve.textContent=String(v);c.appendChild(ve)}
    else{c.setAttribute('t','inlineStr');const is=this.el('is'),t=this.el('t');t.setAttribute('xml:space','preserve');t.textContent=String(v);is.appendChild(t);c.appendChild(is)}}
  val(ref,v){const c=this.cell(ref);let ve=[...c.children].find(x=>x.localName==='v');if(!ve){ve=this.el('v');c.appendChild(ve)}if(typeof v==='number'&&isFinite(v)){c.removeAttribute('t');ve.textContent=String(xr(v,6))}else{c.setAttribute('t','str');ve.textContent=v??''}}
  hide(n){this.row(n).setAttribute('hidden','1')}
  // v127: 열 숨기기(1부터 센 열 번호 a~b) — 30일·31일 없는 달의 빈 날짜 열. 기존 <col> 범위는 쪼개서 숨길 부분만 hidden
  hideCols(a,b){if(a>b)return;let cs=this.d.getElementsByTagNameNS(this.ns,'cols')[0];if(!cs){cs=this.el('cols');this.sd.parentNode.insertBefore(cs,this.sd)}
    const out=[],cov=new Set();for(const c of [...cs.children]){const mn=+c.getAttribute('min'),mx=+c.getAttribute('max');if(mx<a||mn>b){out.push(c);continue}
      const part=(x,y,h)=>{if(x>y)return;const n=c.cloneNode(true);n.setAttribute('min',x);n.setAttribute('max',y);if(h)n.setAttribute('hidden','1');out.push(n);if(h)for(let i=x;i<=y;i++)cov.add(i)};
      part(mn,a-1,false);part(Math.max(mn,a),Math.min(mx,b),true);part(b+1,mx,false)}
    for(let i=a;i<=b;i++)if(!cov.has(i)){const n=this.el('col');n.setAttribute('min',i);n.setAttribute('max',i);n.setAttribute('width','9');n.setAttribute('hidden','1');n.setAttribute('customWidth','1');out.push(n)}
    out.sort((x,y)=>+x.getAttribute('min')-+y.getAttribute('min'));while(cs.firstChild)cs.removeChild(cs.firstChild);out.forEach(n=>cs.appendChild(n))}
  xml(){return new XMLSerializer().serializeToString(this.d)}}
// 근태표 출근 칸 글자: 주·야·주휴·유급·결근·무급·무휴 (세원 파일 근태 글자 + 그날 값)
function pyDayCode(x,ymd,hol){const s=x?.s||{},k=s.근태||'',g=x&&x.pick==='g'&&!x.c.none,f=pyFinal(x),w=new Date(ymd+'T00:00:00').getDay();
  if(/무휴/.test(k))return'무휴';if(/결근/.test(k)&&!g)return'결근';if(/무급/.test(k))return'무급';if(/(년차|연차|유급|경조|휴가)/.test(k))return'유급';
  if(w===0)return'주휴';if(w===6)return'';if(hol.has(ymd))return'유급';
  const worked=(s.기본||0)>0||g||(f&&(f.잔업||f.심야||f.특근||f.시간공제));if(!worked)return'';
  return(f?.night||(f?.심야||0)>0)?'야':'주'}
// v112: 엑셀 수식 값 미리 계산 — 받은 파일을 엑셀 '제한된 보기'·휴대폰·미리보기처럼 다시 계산 안 하는 곳에서 열어도 합계가 보이게, 틀의 모든 수식을 여기서 계산해 값(<v>)으로 같이 넣음.
// 엑셀에서 열면 원래대로 다시 계산(fullCalcOnLoad)하므로 결과는 같음. 틀에 쓰는 함수만: IF·IFERROR·AND·OR·NOT·SUM·SUMIF·COUNTIF·ISNUMBER·MATCH·INDEX·ROUND·MAX·MIN·ABS
const XE=e=>({e});const xIsE=v=>v&&typeof v==='object'&&'e' in v;
function xTok(f){const T=[];let i=0;const re={sp:/^\s+/,str:/^"((?:[^"]|"")*)"/,ref:/^(?:(?:'((?:[^']|'')+)'|([^\s!(),'"=<>+\-*/&^%:;{}]+))!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?(?![A-Za-z0-9_(])/,fn:/^([A-Z][A-Z0-9._]*)\(/,num:/^(\d+(?:\.\d+)?(?:E[+-]?\d+)?)/i,bool:/^(TRUE|FALSE)(?![A-Za-z0-9_(])/,err:/^#(REF!|N\/A|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!)/,col:/^(?:(?:'((?:[^']|'')+)'|([^\s!(),'"=<>+\-*/&^%:;{}]+))!)?\$?([A-Z]{1,3}):\$?([A-Z]{1,3})(?![A-Za-z0-9_(])/,op:/^(<>|<=|>=|[-+*/^&=<>%(),])/};
  while(i<f.length){const r=f.slice(i);let m;
    if(m=r.match(re.sp)){i+=m[0].length;continue}
    if(m=r.match(re.str))T.push({t:'s',v:m[1].replace(/""/g,'"')});
    else if(m=r.match(re.bool))T.push({t:'b',v:m[1]==='TRUE'});
    else if(m=r.match(re.err))T.push({t:'e',v:m[0]});
    else if(m=r.match(re.col))T.push({t:'r',sh:(m[1]||'').replace(/''/g,"'")||m[2]||null,a:m[3]+'1',b:m[4]+'1048576'});
    else if(m=r.match(re.ref))T.push({t:'r',sh:(m[1]||'').replace(/''/g,"'")||m[2]||null,a:m[3].replace(/\$/g,''),b:(m[4]||m[3]).replace(/\$/g,'')});
    else if(m=r.match(re.fn))T.push({t:'f',v:m[1].replace(/^_xlfn\./,'')});
    else if(m=r.match(re.num))T.push({t:'n',v:+m[1]});
    else if(m=r.match(re.op))T.push({t:'o',v:m[1]});
    else throw new Error('수식 읽기 못함: '+r.slice(0,20));
    i+=m[0].length}return T}
function xParse(f){const T=xTok(f);let p=0;const pk=()=>T[p],nx=()=>T[p++],isO=v=>pk()&&pk().t==='o'&&pk().v===v;
  const bin=(next,ops)=>()=>{let a=next();while(pk()&&pk().t==='o'&&ops.includes(pk().v)){const o=nx().v;a={k:'bin',o,a,b:next()}}return a};
  const prim=()=>{const t=nx();if(!t)throw new Error('수식 끝');
    if(t.t==='n'||t.t==='s'||t.t==='b')return{k:'lit',v:t.v};if(t.t==='e')return{k:'lit',v:XE(t.v)};
    if(t.t==='r')return{k:'ref',sh:t.sh,a:t.a,b:t.b};
    if(t.t==='f'){const args=[];if(!isO(')')){do{if(isO(',')||isO(')'))args.push({k:'lit',v:null});else args.push(cmp())}while(isO(',')&&nx())}if(!isO(')'))throw new Error('괄호');nx();return{k:'fn',n:t.v,args}}
    if(t.t==='o'&&t.v==='('){const e=cmp();if(!isO(')'))throw new Error('괄호');nx();return e}
    if(t.t==='o'&&(t.v==='-'||t.v==='+')){const e=pct();return t.v==='-'?{k:'neg',e}:e}
    throw new Error('수식 기호 '+t.v)};
  const pct=()=>{let e=prim();while(isO('%')){nx();e={k:'pct',e}}return e};
  const pow=bin(pct,['^']),mul=bin(pow,['*','/']),add=bin(mul,['+','-']),cat=bin(add,['&']),cmp=bin(cat,['=','<>','<','>','<=','>=']);
  const e=cmp();if(p<T.length)throw new Error('수식 남음');return e}
class PyCalc{constructor(sheets,sst){this.S=sheets;this.sst=sst;this.memo=new Map();this.busy=new Set();this.ast=new Map();this.err=0}
  raw(sh,ref){const x=this.S[sh];if(!x)return XE('#REF!');const m=ref.match(/^([A-Z]+)(\d+)$/),rw=x.rows.get(+m[2]);if(!rw)return null;let c=null;for(const k of rw.children)if(k.getAttribute('r')===ref){c=k;break}if(!c)return null;
    const fe=[...c.children].find(k=>k.localName==='f'),ft=fe&&this.fOf(sh,c,fe);if(ft)return this.cell(sh,ref,c,ft);
    const t=c.getAttribute('t'),ve=[...c.children].find(k=>k.localName==='v');
    if(t==='inlineStr')return c.textContent;if(!ve)return null;const v=ve.textContent;
    if(t==='s')return this.sst[+v]??'';if(t==='str')return v;if(t==='b')return v==='1';if(t==='e')return XE(v);return v===''?null:+v}
  cell(sh,ref,c,f){const k=sh+'!'+ref;if(this.memo.has(k))return this.memo.get(k);if(this.busy.has(k))return XE('#CIRC');this.busy.add(k);const cur0=this.cur;this.cur={sh,ref};
    let v;try{let a=this.ast.get(f);if(!a){a=xParse(f);this.ast.set(f,a)}v=this.ev(a,sh);if(v&&v.rg)v=this.one(v);if(v===null)v=0}catch(e){v=undefined;this.err++;if((this.errs||(this.errs=[])).length<8)this.errs.push(k+' '+(e.message||e.e||e))}
    this.cur=cur0;this.busy.delete(k);this.memo.set(k,v);return v}
  // v115: 공유 수식(t="shared", 뒤 칸은 수식 글자 없음) → 첫 칸 수식을 자리만큼 옮겨서 씀
  fOf(sh,c,fe){const t=fe.textContent;if(t)return t;if(fe.getAttribute('t')!=='shared')return'';const si=fe.getAttribute('si');let m=(this.sf||(this.sf={}))[sh];
    if(!m){m=this.sf[sh]={};this.S[sh]?.rows.forEach(rw=>{for(const k of rw.children){const f=[...k.children].find(z=>z.localName==='f');if(f&&f.getAttribute('t')==='shared'&&f.textContent)m[f.getAttribute('si')]={r:k.getAttribute('r'),f:f.textContent}}})}
    const ms=m[si];if(!ms)return'';const a=ms.r.match(/^([A-Z]+)(\d+)$/),b=c.getAttribute('r').match(/^([A-Z]+)(\d+)$/),dc=xlIdx(b[1])-xlIdx(a[1]),dr=+b[2]-+a[2];
    return ms.f.split(/("(?:[^"]|"")*")/).map((seg,i)=>i%2?seg:seg.replace(/(^|[^A-Za-z0-9_.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/g,(all,pre,d1,col,d2,row)=>pre+d1+(d1?col:xlCol(xlIdx(col)+dc))+d2+(d2?row:String(+row+dr)))).join('')}
  one(r){return this.raw(r.sh,r.a)}
  rng(r){if(xIsE(r))throw r;const a=r.a.match(/^([A-Z]+)(\d+)$/),b=r.b.match(/^([A-Z]+)(\d+)$/),c1=xlIdx(a[1]),c2=xlIdx(b[1]),r1=+a[2];let r2=+b[2];if(r2>=1048576){const x=this.S[r.sh];r2=x?Math.max(r1,...x.rows.keys()):r1}const o=[];for(let y=Math.min(r1,r2);y<=Math.max(r1,r2);y++){const row=[];for(let c=Math.min(c1,c2);c<=Math.max(c1,c2);c++)row.push(this.raw(r.sh,xlCol(c)+y));o.push(row)}return o}
  val(n,sh){const v=this.ev(n,sh);if(v&&v.rg)return this.one(v);if(v===undefined)throw new Error('계산 못함');return v}
  num(v){if(xIsE(v))throw v;if(v==null)return 0;if(typeof v==='boolean')return v?1:0;if(typeof v==='number')return v;const t=String(v).trim();if(t!==''&&isFinite(+t))return+t;throw XE('#VALUE!')}
  str(v){if(xIsE(v))throw v;if(v==null)return'';if(typeof v==='boolean')return v?'TRUE':'FALSE';return String(v)}
  cmpv(a,b,o){if(xIsE(a))throw a;if(xIsE(b))throw b;if(a==null)a=typeof b==='string'?'':typeof b==='boolean'?false:0;if(b==null)b=typeof a==='string'?'':typeof a==='boolean'?false:0;
    const rank=v=>typeof v==='number'?0:typeof v==='string'?1:2;let d;if(rank(a)!==rank(b))d=rank(a)-rank(b);else if(typeof a==='string'){const x=a.toLowerCase(),y=b.toLowerCase();d=x<y?-1:x>y?1:0}else d=(a>b)-(a<b);
    return o==='='?d===0:o==='<>'?d!==0:o==='<'?d<0:o==='>'?d>0:o==='<='?d<=0:d>=0}
  crit(c){let o='=',v=c;if(typeof c==='string'){const m=c.match(/^(<>|<=|>=|=|<|>)?(.*)$/);o=m[1]||'=';v=m[2];if(v!==''&&isFinite(+v))v=+v}
    if(typeof v==='string'&&/[*?~]/.test(v)&&(o==='='||o==='<>')){let rs='';for(let i=0;i<v.length;i++){const ch=v[i];if(ch==='~'&&i+1<v.length){rs+=v[++i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');continue}rs+=ch==='*'?'.*':ch==='?'?'.':ch.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
      const re=new RegExp('^'+rs+'$','i');return x=>{const ok=typeof x==='string'&&re.test(x);return o==='='?ok:!ok}} // v122: 엑셀처럼 * ? 와일드카드, ~ 는 글자 그대로
    return x=>{if(v===''&&o==='=')return x==null||x==='';if(v===''&&o==='<>')return!(x==null||x==='');if(x==null)return false;if(typeof v==='number'&&typeof x!=='number')return o==='<>';if(typeof v==='string'&&typeof x!=='string')return o==='<>';return this.cmpv(x,v,o)}}
  flat(n,sh,out){const v=this.ev(n,sh);if(v&&v.rg){this.rng(v).flat().forEach(x=>out.push({x,ref:true}))}else out.push({x:v,ref:false});return out}
  ev(n,sh){try{return this.ev0(n,sh)}catch(e){if(xIsE(e))return e;throw e}}
  ev0(n,sh){switch(n.k){
    case'lit':return n.v;
    case'ref':return{rg:true,sh:n.sh||sh,a:n.a,b:n.b,single:n.a===n.b};
    case'neg':return-this.num(this.val(n.e,sh));
    case'pct':return this.num(this.val(n.e,sh))/100;
    case'bin':{const a=this.val(n.a,sh),b=this.val(n.b,sh);
      if(['=','<>','<','>','<=','>='].includes(n.o))return this.cmpv(a,b,n.o);if(n.o==='&')return this.str(a)+this.str(b);
      const x=this.num(a),y=this.num(b);if(n.o==='+')return x+y;if(n.o==='-')return x-y;if(n.o==='*')return x*y;if(n.o==='/'){if(y===0)throw XE('#DIV/0!');return x/y}return Math.pow(x,y)}
    case'fn':return this.fn(n.n,n.args,sh)}}
  fn(F,A,sh){const V=i=>this.val(A[i],sh),B=v=>{if(xIsE(v))throw v;if(typeof v==='string'){if(/^true$/i.test(v))return true;if(/^false$/i.test(v))return false;throw XE('#VALUE!')}return!!this.num(v)};
    const nums=()=>{const o=[];A.forEach(a=>this.flat(a,sh,[]).forEach(({x,ref})=>{if(xIsE(x))throw x;if(ref){if(typeof x==='number')o.push(x)}else o.push(this.num(x))}));return o};
    switch(F){
      case'IF':return B(V(0))?(A.length>1?V(1):true):(A.length>2?V(2):false);
      case'IFERROR':{const v=this.ev(A[0],sh);const w=v&&v.rg?this.one(v):v;return xIsE(w)?V(1):w}
      case'AND':return A.every((_,i)=>B(V(i)));case'OR':return A.some((_,i)=>B(V(i)));case'NOT':return!B(V(0));
      case'SUM':return nums().reduce((a,b)=>a+b,0);case'MAX':{const x=nums();return x.length?Math.max(...x):0}case'MIN':{const x=nums();return x.length?Math.min(...x):0}
      case'ABS':return Math.abs(this.num(V(0)));case'INT':return Math.floor(this.num(V(0)));
      case'AVERAGE':{const x=nums();if(!x.length)throw XE('#DIV/0!');return x.reduce((a,b)=>a+b,0)/x.length}
      case'COUNTA':{let n=0;A.forEach(a=>this.flat(a,sh,[]).forEach(({x})=>{if(x!=null&&x!=='')n++}));return n}
      case'COUNT':{let n=0;A.forEach(a=>this.flat(a,sh,[]).forEach(({x})=>{if(typeof x==='number')n++}));return n}
      case'ROW':{if(!A.length)return+(this.cur?.ref||'A0').replace(/^[A-Z]+/,'');const r=this.ev(A[0],sh);if(!r||!r.rg)throw XE('#VALUE!');return+r.a.replace(/^[A-Z]+/,'')}
      case'INDIRECT':{const t=this.str(V(0)).trim(),m=t.match(/^(?:(?:'((?:[^']|'')+)'|([^!]+))!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/i);if(!m)throw XE('#REF!');const s2=(m[1]||'').replace(/''/g,"'")||m[2]||sh;if(!this.S[s2])throw XE('#REF!');
        const a=m[3].toUpperCase()+m[4],b=m[5]?m[5].toUpperCase()+m[6]:a;return{rg:true,sh:s2,a,b,single:a===b}}
      case'ROUND':return xr(this.num(V(0)),A.length>1?this.num(V(1)):0);
      case'ISNUMBER':{const v=this.ev(A[0],sh),w=v&&v.rg?this.one(v):v;return typeof w==='number'}
      case'COUNTIF':{const r=this.ev(A[0],sh),t=this.crit(V(1));return this.rng(r).flat().filter(t).length}
      case'SUMIF':{const r=this.ev(A[0],sh),t=this.crit(V(1)),s=A.length>2?this.ev(A[2],sh):r,R=this.rng(r),Sx=this.rng(s);let o=0;R.forEach((row,i)=>row.forEach((x,j)=>{if(t(x)){const y=Sx[i]?.[j];if(typeof y==='number')o+=y}}));return o}
      case'MATCH':{const key=V(0),r=this.ev(A[1],sh),L=this.rng(r).flat();const ty=A.length>2?this.num(V(2)):1;if(ty!==0)throw new Error('MATCH 종류');if(xIsE(key))throw key;
        const i=L.findIndex(x=>x!=null&&typeof x===typeof key&&this.cmpv(x,key,'='));if(i<0)throw XE('#N/A');return i+1}
      case'INDEX':{const r=this.ev(A[0],sh);if(xIsE(r))throw r;if(!r||!r.rg)throw XE('#VALUE!');const a=r.a.match(/^([A-Z]+)(\d+)$/),b=r.b.match(/^([A-Z]+)(\d+)$/),c1=xlIdx(a[1]),c2=xlIdx(b[1]),r1=+a[2],r2=+b[2],i=this.num(V(1)),j=A.length>2?this.num(V(2)):1;
        const one=r1===r2&&A.length<3,ri=one?1:i,ci=one?i:j;if(ri<1||ci<1||ri>r2-r1+1||ci>c2-c1+1)throw XE('#REF!');return this.raw(r.sh,xlCol(c1+ci-1)+(r1+ri-1))??null}
      default:throw new Error('모르는 함수 '+F)}}}
// 모든 시트의 수식 칸에 계산값 넣기. 계산 못 한 칸은 틀 값 그대로(엑셀이 열 때 다시 계산)
function pyXlCalc(sheets,sst){const C=new PyCalc(sheets,sst);let n=0;
  for(const[sh,x]of Object.entries(sheets))x.rows.forEach(rw=>{for(const c of rw.children){const fe=[...c.children].find(k=>k.localName==='f'),ft=fe&&C.fOf(sh,c,fe);if(!ft)continue;
    const v=C.cell(sh,c.getAttribute('r'),c,ft);if(v===undefined)continue;
    let ve=[...c.children].find(k=>k.localName==='v');if(!ve){ve=x.el('v');c.appendChild(ve)}
    if(typeof v==='number'){c.removeAttribute('t');ve.textContent=String(+v.toPrecision(15))}
    else if(typeof v==='boolean'){c.setAttribute('t','b');ve.textContent=v?'1':'0'}
    else if(xIsE(v)){c.setAttribute('t','e');ve.textContent=v.e}
    else{c.setAttribute('t','str');ve.textContent=String(v)}n++}});
  return{n,err:C.err,errs:C.errs||[]}}
function pySst(xml){if(!xml)return[];const d=new DOMParser().parseFromString(xml,'application/xml');return[...d.getElementsByTagNameNS(d.documentElement.namespaceURI,'si')].map(si=>[...si.getElementsByTagNameNS(d.documentElement.namespaceURI,'t')].filter(t=>t.parentNode===si||t.parentNode.parentNode===si&&t.parentNode.localName==='r').map(t=>t.textContent).join(''))}
/* v274: 41명이 넘는 달(26년 12월 47명)은 근태표4(41~50번)·근태표5(51~60번)를 더함 — 25년 1·8월 실제 도급비 파일도 근태표3 바로 뒤에 같은 모양으로 있음.
   틀의 근태표3을 그대로 복사하고, 청구내역서 지각·연장·휴일·심야 수식이 새 장에서도 사람을 찾게 이어 붙임(전에는 41번째부터 그 시간·금액이 빠졌음). 40명까지는 틀 그대로 */
async function pyDgMoreSheets(zip,n){const add=[];for(let k=4;k*10<n;k++)add.push('근태표'+k);if(!add.length)return add;
  const rd=f=>zip.file(f).async('string');let wb=await rd('xl/workbook.xml'),rl=await rd('xl/_rels/workbook.xml.rels'),ct=await rd('[Content_Types].xml');
  const tag=wb.match(/<sheet [^>]*name="근태표3"[^>]*>/)[0],src='xl/'+rl.match(new RegExp(`Id="${tag.match(/r:id="([^"]+)"/)[1]}"[^>]*Target="([^"]+)"`))[1],srcR=src.replace('worksheets/','worksheets/_rels/')+'.rels';
  const xml=await rd(src),xr0=await rd(srcR),dr=xr0.match(/drawings\/(drawing\d+\.xml)/)[1],dx=await rd('xl/drawings/'+dr);let tags='';
  add.forEach((nm,i)=>{const f=`sheet9${i}.xml`,d=`drawing9${i}.xml`,id=`rId90${i}`;
    zip.file('xl/worksheets/'+f,xml);zip.file(`xl/worksheets/_rels/${f}.rels`,xr0.split(dr).join(d));zip.file('xl/drawings/'+d,dx);
    tags+=`<sheet name="${nm}" sheetId="${90+i}" state="visible" r:id="${id}"/>`;
    rl=rl.replace('</Relationships>',`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${f}"/></Relationships>`);
    ct=ct.replace('</Types>',`<Override PartName="/xl/worksheets/${f}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/${d}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`)});
  const at=(wb.slice(0,wb.indexOf(tag)).match(/<sheet /g)||[]).length; // 근태표3 뒤 시트들은 번호가 밀리므로 인쇄 영역 번호도 같이 밂
  wb=wb.replace(/localSheetId="(\d+)"/g,(m,i)=>+i>at?`localSheetId="${+i+add.length}"`:m).replace(tag,()=>tag+tags);
  zip.file('xl/workbook.xml',wb);zip.file('xl/_rels/workbook.xml.rels',rl);zip.file('[Content_Types].xml',ct);return add}
function pyDgMoreF(f,add){const i=f.indexOf('IF(ISNUMBER(MATCH('),j=f.lastIndexOf('IF(ISNUMBER(MATCH(');if(i<0||!f.slice(j).includes('근태표3!'))return null;
  const m=f.slice(j).match(/^([\s\S]*),""(\)+)$/);if(!m)return null; // 마지막 갈래(근태표3에도 없으면 "") 자리에 새 장을 이어 붙임
  return f.slice(0,j)+m[1]+','+add.map(n=>m[1].split('근태표3!').join(n+'!')+',').join('')+'""'+')'.repeat(add.length)+m[2]}
async function pyDgExcel(){await pyZipLib();
  const res=await fetch('tpl/sewon-dogeupbi.xlsx',{cache:'no-cache'});if(!res.ok)throw new Error('도급비 틀 파일을 불러오지 못했습니다.');
  const zip=await JSZip.loadAsync(await res.arrayBuffer());
  const rows=pyDgBill().sort((a,b)=>pyHwa(a)-pyHwa(b)||(a.hire||'9999').localeCompare(b.hire||'9999')),X=pyDgExtra(),Y=+pyS.from.slice(0,4),M=+pyS.from.slice(5,7),MM=String(M).padStart(2,'0'),last=new Date(Y,M,0).getDate(),hol=pyRes.hol,W='일월화수목금토';
  if(rows.length>60)throw new Error(`사람이 ${rows.length}명이라 틀(60명)보다 많습니다.`);
  const more=await pyDgMoreSheets(zip,rows.length);
  // 시트 이름 → 파일
  const wbx=await zip.file('xl/workbook.xml').async('string'),rel=await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const rid={};rel.replace(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g,(_,i,t)=>{rid[i]=t.replace(/^\/?xl\//,'')});
  const path={};wbx.replace(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g,(_,n,i)=>{path[n.replace(/&amp;/g,'&')]='xl/'+rid[i]});
  const WS={},open=async n=>WS[n]||(WS[n]=new PyXS(await zip.file(path[n]).async('string'))),save=()=>{};
  // v114: 서식 바꾸기 — 빨간 글씨는 검정(원본 서식이 빨강이라 헷갈림, 사용자 12-01), 「다른 날 목록」에 뜬 날은 노란 바탕
  const SD=new DOMParser().parseFromString(await zip.file('xl/styles.xml').async('string'),'application/xml'),SN=SD.documentElement.namespaceURI,sq=(p,t)=>p.getElementsByTagNameNS(SN,t)[0];
  /* v196: 조건부 서식 글씨 크기 빼기 (209시간 아닌 사람 I칸이 11pt로 커지던 것, 사용자 12-03). 색은 그대로 */
  /* v199: 크기뿐 아니라 글꼴(돋움)도 빼서 칸 원래 글꼴(굴림체 8) 그대로, 빨강만 (v196 뒤 40.0이 작아 보인 것, 사용자 12-03) */
  {const dx=sq(SD,'dxfs');if(dx)['sz','name','charset','family','scheme'].forEach(t=>[...dx.getElementsByTagNameNS(SN,t)].forEach(e=>{if(e.parentNode.localName==='font')e.parentNode.removeChild(e)}))}
  const fontsE=sq(SD,'fonts'),fillsE=sq(SD,'fills'),xfsE=sq(SD,'cellXfs'),fontL=()=>[...fontsE.children],xfL=()=>[...xfsE.children];
  const isRed=fi=>{const c=fontL()[fi]?.getElementsByTagNameNS(SN,'color')[0];return!!c&&(/^FF(FF0000|C00000)$/i.test(c.getAttribute('rgb')||'')||c.getAttribute('indexed')==='10')};
  const addX=(s,ch)=>{const x=xfL()[+s||0].cloneNode(true);ch(x);xfsE.appendChild(x);xfsE.setAttribute('count',xfsE.children.length);return String(xfsE.children.length-1)};
  let blackF=null,yelF=null;const stC=new Map();
  const blackFont=fi=>{const k='f'+fi;if(stC.has(k))return stC.get(k);const f=fontL()[fi].cloneNode(true),c=f.getElementsByTagNameNS(SN,'color')[0];c.removeAttribute('indexed');c.removeAttribute('theme');c.setAttribute('rgb','FF000000');fontsE.appendChild(f);fontsE.setAttribute('count',fontsE.children.length);stC.set(k,fontsE.children.length-1);return fontsE.children.length-1};
  const toBlack=s=>{if(s==null)return s;const k='b'+s;if(stC.has(k))return stC.get(k);const fi=+(xfL()[+s].getAttribute('fontId')||0);const v=isRed(fi)?addX(s,x=>{x.setAttribute('fontId',blackFont(fi));x.setAttribute('applyFont','1')}):s;stC.set(k,v);return v};
  const toYellow=s=>{const k='y'+s;if(stC.has(k))return stC.get(k);if(yelF==null){const f=SD.createElementNS(SN,'fill'),pf=SD.createElementNS(SN,'patternFill'),fg=SD.createElementNS(SN,'fgColor'),bg=SD.createElementNS(SN,'bgColor');pf.setAttribute('patternType','solid');fg.setAttribute('rgb','FFFFFF00');bg.setAttribute('indexed','64');pf.appendChild(fg);pf.appendChild(bg);f.appendChild(pf);fillsE.appendChild(f);fillsE.setAttribute('count',fillsE.children.length);yelF=fillsE.children.length-1}
    const v=addX(s,x=>{x.setAttribute('fillId',yelF);x.setAttribute('applyFill','1')});stC.set(k,v);return v};
  // v142: 토요일 칸 색을 하늘색(CCFFFF) → 엑셀 「파랑, 강조 1, 80% 더 밝게」(D9E1F2)로 (사용자 12-02)
  let satF=null;const toSat=s=>{const k='t'+s;if(stC.has(k))return stC.get(k);const fl=[...fillsE.children][+(xfL()[+s]?.getAttribute('fillId')||0)],fg=fl?.getElementsByTagNameNS(SN,'fgColor')[0];if(!fg||!/^FFCCFFFF$/i.test(fg.getAttribute('rgb')||'')){stC.set(k,s);return s}
    if(satF==null){const f=SD.createElementNS(SN,'fill'),pf=SD.createElementNS(SN,'patternFill'),g=SD.createElementNS(SN,'fgColor'),bg=SD.createElementNS(SN,'bgColor');pf.setAttribute('patternType','solid');g.setAttribute('rgb','FFD9E1F2');bg.setAttribute('indexed','64');pf.appendChild(g);pf.appendChild(bg);f.appendChild(pf);fillsE.appendChild(f);fillsE.setAttribute('count',fillsE.children.length);satF=fillsE.children.length-1}
    const v=addX(s,x=>{x.setAttribute('fillId',satF);x.setAttribute('applyFill','1')});stC.set(k,v);return v};
  const blackRows=(x,r1,r2,c2,skip)=>{for(let r=r1;r<=r2;r++){const rw=x.rows.get(r);if(!rw)continue;for(const c of rw.children){const s=c.getAttribute('s'),ci=xlIdx(c.getAttribute('r').replace(/\d+/g,''));if(s==null||ci>c2||skip?.(ci))continue;const b=toBlack(s);if(b!==s)c.setAttribute('s',b)}}};
  const ymdOf=d=>`${Y}-${MM}-${String(d).padStart(2,'0')}`,kindOf=d=>{const ymd=ymdOf(d),w=new Date(Y,M-1,d).getDay();return w===6?'토':w===0||hol.has(ymd)?'휴':'평'};
  // 틀(2026년 10월)의 칸 종류: 10/1 목, 토=3·10·17·24·31, 일=4·11·18·25, 공휴일 5·9 → 같은 줄의 평일 M(6일)·토 Q(10일)·일 R(11일) 칸 서식을 빌려 씀
  const tKind=d=>[3,10,17,24,31].includes(d)?'토':[4,11,18,25,5,9].includes(d)?'휴':'평',refC={평:'M',토:'Q',휴:'R'};
  const sheets=['근태표','근태표1','근태표2','근태표3',...more];
  for(let si=0;si<sheets.length;si++){const x=await open(sheets[si]);
    for(let r=4;r<=86;r++){const ref={평:x.s(refC.평+r),토:x.s(refC.토+r),휴:x.s(refC.휴+r)};for(let d=1;d<=31;d++){const col=xlCol(6+d),k=d<=last?kindOf(d):'평';if(k!==tKind(d)&&ref[k]!=null)x.cell(col+r).setAttribute('s',ref[k])}}
    for(let d=1;d<=last;d++)if(kindOf(d)==='토'){const col=xlCol(6+d);for(let r=4;r<=86;r++){const s0=x.s(col+r);if(s0==null)continue;const s1=toSat(s0);if(s1!==s0)x.cell(col+r).setAttribute('s',s1)}} // v142: 토요일 색 D9E1F2
    for(let d=1;d<=31;d++){const col=xlCol(6+d);if(d<=last){x.set(col+'5',d);x.set(col+'6',W[new Date(Y,M-1,d).getDay()])}else{x.set(col+'5','');x.set(col+'6','')}}
    x.set('AN6',last);x.hideCols(8+last,38); // v127: 30일·31일 없는 달은 빈 날짜 열 숨김(H=1일 … AL=31일)
    for(let b=0;b<10;b++){const o=rows[si*10+b],r0=7+b*8;if(!o)continue;const cm=new Map(o.r.cells.filter(Boolean).map(c=>[c.d,c]));
      x.set('A'+r0,si*10+b+1);x.set('B'+r0,o.r.name);x.set('C'+r0,o.gubun||o.emp?.gender||'');x.set('D'+r0,o.dept);
      if(o.hire)x.set('E'+r0,xlSerial(o.hire));if(o.term)x.set('F'+r0,xlSerial(o.term));
      for(let d=1;d<=last;d++){const ymd=ymdOf(d),col=xlCol(6+d);if(ymd<pyS.from||ymd>pyS.to)continue;if((o.hire&&ymd<o.hire)||(o.term&&ymd>o.term))continue;
        const c=cm.get(ymd),f=pyFinal(c),code=pyDayCode(c,ymd,hol);if(code)x.set(col+r0,code);if(!f)continue;
        const put=(i,v)=>{if(v)x.set(col+(r0+i),v)};put(1,f.잔업);put(2,f.특근);put(3,f.특근잔업);put(4,f.심야);put(5,-(f.시간공제||0));
        if(!o.r.hwa&&(f.tr||[]).length)x.set(col+(r0+6),f.tr.join('/'))}
      for(let d=1;d<=last;d++){const c=cm.get(ymdOf(d));if(!c||!c.diff.length)continue;const col=xlCol(6+d);for(let i=0;i<7;i++){const cl=x.cell(col+(r0+i)),s0=cl.getAttribute('s');cl.setAttribute('s',toYellow(kindOf(d)==='평'?toBlack(s0):s0))}}}
    blackRows(x,7,86,xlIdx('AP'),ci=>{const d=ci-6;return d>=1&&d<=last&&kindOf(d)!=='평'}); // 평일 칸만 검정(사용자 12-01), 토·일·공휴일 칸 글씨색은 틀 그대로
    save(sheets[si],x)}
  // 청구내역서(생산직): 8~67줄 = 사람, 69 일용직, 70 소계, 75~80 퇴직금, 81 소계
  const q=await open('청구내역서(생산직)'),mark=q.s('AS1'),yy=v=>v?v.slice(2,10).replace(/-/g,'.'):'';
  if(more.length)for(let i=0;i<60;i++)['M','N','O','P','Q'].forEach(c=>{const fe=[...q.cell(c+(8+i)).children].find(k=>k.localName==='f');if(!fe)return; /* 틀에 수식 없이 값만 넣는 칸(M15 등)은 그대로 */const nf=pyDgMoreF(fe.textContent,more);if(!nf)throw new Error('청구내역서 수식을 근태표4에 잇지 못했습니다 ('+c+(8+i)+')');fe.textContent=nf});
  for(let i=0;i<60;i++){const R=8+i,o=rows[i];
    if(!o){for(let c=0;c<=49;c++)q.clear(xlCol(c)+R);q.hide(R);continue}
    q.set('A'+R,i+1);q.set('B'+R,o.dept);q.set('C'+R,o.r.name);q.set('D'+R,o.gubun||o.emp?.gender||'');q.set('E'+R,yy(o.hire));q.set('F'+R,yy(o.term));
    q.set('G'+R,o.G||'');q.set('H'+R,o.H||'');q.set('I'+R,o.I);q.set('J'+R,o.J||'');q.set('L'+R,o.L||'');q.set('R'+R,o.R||'');q.set('U'+R,o.U||'');
    q.set('AB'+R,o.AB||'');q.set('AC'+R,o.AC||'');q.set('AE'+R,o.AE||'');
    if(o.R||+o.mm.ADx)q.set('AD'+R,o.AD||'',`(G${R}+H${R})*R${R}*1.5`+(+o.mm.ADx?`+${+o.mm.ADx}`:''));else q.clear('AD'+R);
    if(o.pp.noNP){q.clear('AK'+R);if(mark)q.cell('AK'+R).setAttribute('s',mark)}if(o.pp.noFee){q.clear('AQ'+R);q.clear('AR'+R);if(mark){q.cell('AQ'+R).setAttribute('s',mark);q.cell('AR'+R).setAttribute('s',mark)}}
    const cv={M:o.M||'',N:o.N||'',O:o.O||'',P:o.P||'',Q:o.Q||'',T:o.T,V:o.V||'',W:o.W||'',X:o.X||'',Y:o.Y||'',Z:o.Z||'',AA:o.AA||'',AF:o.AF,AJ:o.AJ,AL:o.AL,AM:o.AM,AN:o.AN,AO:o.AO,AU:o.AU,AW:o.AW};
    if(!o.pp.noNP)cv.AK=o.AK;if(!o.pp.noFee){cv.AQ=o.AQ;cv.AR=o.AR}
    Object.entries(cv).forEach(([k,v])=>q.val(k+R,v))}
  const dAF=X.daily,dAU=xr(dAF*DG_R.day,-1),dAW=xr(dAF+dAU,-1);
  q.set('C69','일용직');q.val('AF69',dAF);q.val('AU69',dAU);q.val('AW69',dAW);
  const sum=k=>rows.reduce((a,o)=>a+(+o[k]||0),0)+(k==='AF'?dAF:k==='AU'?dAU:k==='AW'?dAW:0);
  ['H','I','J','L','M','N','O','P','Q','R','T','U','V','W','X','Y','Z','AA','AB','AC','AD','AE','AF','AJ','AK','AL','AM','AN','AO','AQ','AR','AU','AW'].forEach(k=>q.val(k+'70',sum(k)));
  const ret=X.retire.slice(0,6);let retT=0;
  for(let k=0;k<6;k++){const R=75+k,x=ret[k];['B','C','D','E','F','G','AW'].forEach(c=>q.clear(c+R));q.set('A'+R,k+1);if(!x)continue;const e=pyEmp(x.name||'');
    q.set('B'+R,e?.department||'');q.set('C'+R,x.name||'');q.set('D'+R,e?.gender||'');q.set('E'+R,yy(e?.hire_date));q.set('F'+R,yy(e?.termination_date));q.set('G'+R,+e?.hourly_wage||'');q.set('AW'+R,+x.amt||0);retT+=+x.amt||0}
  blackRows(q,8,81,xlIdx('AW'));
  /* v199: 결근·무휴(J)·지각·조퇴(M)도 0보다 크면 빨강 — 209시간 아닌 I칸과 같은 조건부 서식 (사용자 12-03 「지각도 빨간표시」) */
  {const cf=q.d.getElementsByTagNameNS(q.ns,'conditionalFormatting')[0];if(cf)['J','M'].forEach((c,k)=>{const n=cf.cloneNode(true),rl=n.getElementsByTagNameNS(q.ns,'cfRule')[0],fm=n.getElementsByTagNameNS(q.ns,'formula')[0];n.setAttribute('sqref',`${c}8:${c}67`);rl.setAttribute('priority',String(3+k));fm.textContent=`AND($C8<>"",ISNUMBER(${c}8),${c}8>0)`;cf.parentNode.insertBefore(n,cf.nextSibling)})}
  q.val('AW81',retT);const tot=sum('AW')+retT;q.val('AW83',tot);q.val('AW84',tot*0.1);q.val('AW85',tot*1.1);
  save('청구내역서(생산직)',q);
  const dl=await open('일용직근태현황');for(let r=4;r<=13;r++)['A','B','C','D'].forEach(c=>dl.clear(c+r));
  if(dAF){dl.set('A4','일용직');dl.set('B4',dAF);dl.set('C4',`${M}월`)}dl.val('B14',dAF);dl.val('B15',dAU);dl.val('B16',dAW);save('일용직근태현황',dl);
  // 표지 3장: 날짜와 금액
  const dt=X.date||pyYmd(new Date()),[dy,dm,dd]=dt.split('-'),dts=`${dy} 년   ${dm}월  ${dd}일`;
  const AF=sum('AF'),AO=sum('AO'),AU=sum('AU'),sub=xr(AF+AO+AU,-1),tsub=xr(AF+AO+AU+retT,-1);
  const c1=await open('표지(도급비)');[['H8',AF],['H9',AO],['H10',AU],['H11',0],['H12',sub],['H13',sub*0.1],['H14',sub*1.1]].forEach(([r,v])=>c1.val(r,v));c1.set('I16',dts);save('표지(도급비)',c1);
  const c2=await open('표지(퇴직금)');[['H8',retT],['H9',retT],['H10',retT*0.1],['H11',retT*1.1]].forEach(([r,v])=>c2.val(r,v));c2.set('I13',dts);save('표지(퇴직금)',c2);
  const c3=await open('표지(합계)');[['H8',AF],['H9',AO],['H10',AU],['H11',retT],['H12',0],['H13',tsub],['H14',tsub*0.1],['H15',tsub*1.1]].forEach(([r,v])=>c3.val(r,v));c3.set('I17',dts);save('표지(합계)',c3);
  // 글상자 월 글자
  for(const n of Object.keys(zip.files).filter(n=>/^xl\/drawings\/drawing\d+\.xml$/.test(n))){const t=await zip.file(n).async('string');zip.file(n,t.replace(/\{\{MM\}\}/g,MM))}
  // 수식 값 미리 계산 → 다시 계산 안 하는 보기에서도 합계가 보이게
  for(const n of Object.keys(path))await open(n);
  const sst=pySst(await zip.file('xl/sharedStrings.xml')?.async('string')),cr=pyXlCalc(WS,sst);if(cr.err)console.warn('수식 계산 못 한 칸',cr.err);
  Object.entries(WS).forEach(([n,x])=>zip.file(path[n],/^근태표/.test(n)?xlZoomXml(x.xml(),55):x.xml())); // v196: 근태표는 늘 55%
  zip.file('xl/styles.xml',new XMLSerializer().serializeToString(SD));
  const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',compression:'DEFLATE'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`${Y}년 ${MM}월 도급비(생산직)-(주)가나안산업.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}

// v110: 맞춰보기 결과 엑셀 한 파일(시트 3장): ① 가치업 기록(원래 칸 + 계산값) ② 세원 가나안(올린 파일 모양, 「기록대로」 고른 날만 바뀜·합계 다시 셈) ③ 서로 다른 날
async function pyExportS(kind){if(kind==='final')return pyDgExcel();if(!window.ExcelJS)return alert('엑셀 기능을 불러오지 못했습니다.');if(!pyS?.sheet)return alert('세원 파일을 다시 올려 주세요.');
  const S=pyS.sheet,R=S.rows.map(r=>(r||[]).slice()),fix=new Map(),warn=new Map(),W='일월화수목금토',r0=S.r0||0,c0=S.c0||0;
  const colOf=new Map(S.cols.map(x=>[x.d,x.c])),trS=a=>a.map(k=>k+'/').join(''),put=(i,c,v,old)=>{R[i]=R[i]||[];R[i][c]=v;fix.set(i+','+c,old)};
  const touched=new Set(),dl=d=>{const t=new Date(d+'T00:00:00');return`${t.getMonth()+1}/${t.getDate()}(${W[t.getDay()]})`};
  const fill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}}),thin={style:'thin',color:{argb:'FF999999'}},B={top:thin,left:thin,bottom:thin,right:thin};
  pyRes.rows.forEach(r=>{const p=pyS.ppl.find(q=>q.name===r.name);if(!p)return;const A=p.at;
    r.cells.forEach(x=>{if(!x||!x.diff.length)return;const c=colOf.get(x.d);if(c==null)return;
      if(x.trd&&x.pick!=='s'&&(x.pick!=='g'||x.c.none)&&A.교통비!=null&&trS(x.trd)!==trS(x.st)){put(A.교통비,c,trS(x.trd)||null,`세원 ${trS(x.st)||'없음'}`);touched.add(p)}
      if(x.pick!=='g'||x.c.none){if(x.c.none)return;PY_F.forEach(f=>{if(A[f]!=null&&Math.abs((x.c[f]||0)-(x.s[f]||0))>0.001)warn.set(A[f]+','+c,`가치업 기록대로면 ${x.c[f]||0}`)});
        if(A.교통비!=null&&!(x.trd&&x.pick!=='s')&&trS(x.c.tr)!==trS(x.st))warn.set(A.교통비+','+c,`가치업 기록대로면 ${trS(x.c.tr)||'없음'}`);return}
      PY_F.forEach(f=>{const nv=x.c[f]||0,ov=x.s[f]||0;if(Math.abs(nv-ov)<0.001||A[f]==null)return;put(A[f],c,nv||(typeof R[A[f]][c]==='number'?0:null),`세원 ${ov}`)});
      const nt=trS(x.c.tr),ot=trS(x.st);if(nt!==ot&&A.교통비!=null)put(A.교통비,c,nt||null,`세원 ${ot||'없음'}`);touched.add(p)})});
  // 바뀐 사람 합계 다시 셈: 줄마다 시간(합)·횟수, 근태 줄 잔업·특근·특잔·심야·차감, 교통비 조·정·잔 횟수
  const hc=S.hc,sc=S.sc,cs=S.cols.map(x=>x.c);
  touched.forEach(p=>{const A=p.at,tot={};
    PY_F.forEach(f=>{const i=A[f];if(i==null)return;const v=cs.map(c=>pyNum(R[i][c]));tot[f]=v.reduce((a,b)=>a+b,0);R[i][hc]=tot[f];R[i][hc+1]=v.filter(Boolean).length});
    const sk={잔업:'잔업',특근:'특근',특근잔업:'특잔',심야:'심야',시간공제:'차감'};Object.entries(sk).forEach(([f,k])=>{if(sc[k]!=null&&tot[f]!=null)R[A.근태][sc[k]]=tot[f]});
    if(A.교통비!=null){const n=k=>cs.filter(c=>String(R[A.교통비][c]??'').includes(k)).length;[['조','조출'],['정','정퇴'],['잔','잔퇴']].forEach(([k,h],j)=>{R[A.교통비][hc+j]=n(k);if(sc[h]!=null)R[A.근태][sc[h]]=n(k)})}});
  const wb=new ExcelJS.Workbook(),M=+pyS.from.slice(5,7);
  // ① 가치업 기록
  if(kind==='g'){const gs=wb.addWorksheet('가치업 기록',{views:[{state:'frozen',ySplit:1}]}),raw=pyG?.raw||new Map(),pair=pyPref().pair||{},endM=pyYmd(new Date(+pyS.from.slice(0,4),M,0));
  let H0=null;raw.forEach(v=>{if(!H0)H0=v.H});
  if(H0){const H=H0.map(x=>String(x??'').trim()),ex=['계산 잔업','특근','특근잔업','심야','시간공제','교통비','세원 파일과'];const hrw=gs.addRow([...H,...ex]);hrw.font={bold:true};hrw.eachCell(c=>{c.fill=fill('FFDCE6F1');c.border=B});
    const ti=new Set(['출근','퇴근']),di=H.indexOf('날짜');H.forEach((h,k)=>{gs.getColumn(k+1).width=h==='날짜'?11:ti.has(h)?8:/이름|매장/.test(h)?24:/계좌/.test(h)?24:9});ex.forEach((_,k)=>gs.getColumn(H.length+k+1).width=k===6?26:8);
    pyRes.rows.forEach(r=>{const gk=r.g?.name,rw=gk&&raw.get(gk);if(!rw)return;const cm=new Map(r.cells.filter(Boolean).map(x=>[x.d,x]));
      [...rw.rows.keys()].filter(d=>d>=pyS.from&&d<=endM).sort().forEach(d=>{const src=rw.rows.get(d),x=cm.get(d),c=x?.c||pyCalc(d,r.g.days[d],pyRes.hol,pyPref());
        const row=gs.addRow([...H.map((h,k)=>src[k]??null),...(c.none?['','','','','','',c.code||'']:[c.잔업||null,c.특근||null,c.특근잔업||null,c.심야||null,c.시간공제||null,trS(c.tr)||null]),x?(x.diff.length?(x.pick==='g'?'다름 → 기록대로 씀':x.pick==='s'?'다름 → 세원대로 씀':'다름: '+x.diff.join('·')):'같음'):d>pyS.to?'세원 기간 뒤':'']);
        row.eachCell({includeEmpty:true},(cl,k)=>{cl.border=B;const h=H[k-1];if(cl.value instanceof Date)cl.numFmt=h==='날짜'?'yyyy-mm-dd':ti.has(h)?'hh:mm':'yyyy-mm-dd hh:mm'});
        if(x?.diff.length)row.eachCell({includeEmpty:true},cl=>cl.fill=fill(x.pick==='g'?'FFFFF2CC':'FFFDE2E2'))});
      gs.addRow([])})}
  else gs.addRow(['가치업 근무기록을 올리지 않았습니다.'])}
  // ② 세원 가나안 (올린 파일 모양)
  if(kind==='s'){const ws=wb.addWorksheet('세원 가나안',{views:[{state:'frozen',xSplit:3+c0,ySplit:S.hr+2+r0}],pageSetup:{orientation:'landscape',paperSize:9,fitToPage:true,fitToWidth:1,fitToHeight:0}});
  const maxC=Math.max(...R.map(r=>r.length)),cell=(i,c)=>ws.getCell(i+1+r0,c+1+c0);
  for(let c=0;c<maxC;c++){const w=S.widths[c+c0];ws.getColumn(c+1+c0).width=w?.wch||(w?.wpx?w.wpx/7:null)||(c<3?9:cs.includes(c)?5.2:6)}
  R.forEach((r,i)=>(r||[]).forEach((v,c)=>{if(v!=null&&v!=='')cell(i,c).value=v}));
  S.merges.forEach(m=>{try{ws.mergeCells(m.s.r+1,m.s.c+1,m.e.r+1,m.e.c+1)}catch(e){}});
  for(let i=S.hr;i<R.length;i++)for(let c=0;c<maxC;c++){const cl=cell(i,c);cl.border=B;cl.font={size:9};cl.alignment={vertical:'middle',horizontal:'center',wrapText:i<=S.hr+1};if(i<=S.hr+1)cl.fill=fill('FFF1F5F9')}
  for(let i=0;i<S.hr;i++)(R[i]||[]).forEach((v,c)=>{if(v!=null)cell(i,c).font={bold:true,size:11}});
  warn.forEach((t,k)=>{const[i,c]=k.split(',').map(Number),cl=cell(i,c);cl.fill=fill('FFFDE2E2');cl.font={size:9,bold:true,color:{argb:'FFB91C1C'}};cl.note=t+' (세원 값 그대로 둠)'});
  fix.forEach((old,k)=>{const[i,c]=k.split(',').map(Number),cl=cell(i,c);cl.fill=fill('FFFFF2CC');cl.font={size:9,bold:true,color:{argb:'FFC00000'}};cl.note=`${old} → 가치업 기록대로 고침`});
}
  // ③ 서로 다른 날
  if(kind==='cmp'){const ls=wb.addWorksheet('서로 다른 날',{views:[{state:'frozen',ySplit:2}]}),t=d=>d?d.toTimeString().slice(0,5):'';
  ls.addRow(['노란 줄 = 기록대로 고침, 분홍 줄 = 세원 값 그대로(확인 필요), 흰 줄 = 세원대로 고름']).font={italic:true,color:{argb:'FF64748B'}};
  const lh=ls.addRow(['날짜','이름','출근','퇴근','다른 칸','세원 잔업','세원 특근','세원 특잔','세원 심야','세원 공제','세원 교통비','기록 잔업','기록 특근','기록 특잔','기록 심야','기록 공제','기록 교통비','쓴 값']);lh.font={bold:true};lh.eachCell(c=>{c.fill=fill('FFDCE6F1');c.border=B});
  let nd=0;pyRes.rows.forEach(r=>r.cells.forEach(x=>{if(!x||!x.diff.length)return;nd++;
    const row=ls.addRow([dl(x.d),r.name,t(x.io?.i),t(x.io?.o),x.diff.join(','),...PY_F.map(f=>x.s[f]||0),trS(x.st),...PY_F.map(f=>x.c[f]||0),x.c.none?x.c.code:trS(x.c.tr),x.pick==='g'?'기록대로':x.pick==='s'?'세원대로':'세원 값(안 고름)']);
    row.eachCell({includeEmpty:true},c=>{c.border=B;if(x.pick!=='s')c.fill=fill(x.pick==='g'?'FFFFF2CC':'FFFDE2E2')})}));
  if(!nd)ls.addRow(['','세원 파일과 가치업 기록이 모두 같습니다.']);
  ls.columns.forEach((c,k)=>c.width=k<2?10:k===4?16:k===17?16:10)}
  wb.eachSheet(w=>{w.views=(w.views&&w.views.length?w.views:[{}]).map(v=>({...v,zoomScale:55,zoomScaleNormal:55}))});
  const buf=await wb.xlsx.writeBuffer(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  a.download=String(pyS.file||'').replace(/\.(xlsx?)$/i,'')?(kind==='g'?`${M}월 가치업 근무기록(맞춰봄).xlsx`:kind==='s'?String(pyS.file).replace(/\.(xlsx?)$/i,'')+'(맞춰봄).xlsx':`${M}월 급여 서로 다른 날.xlsx`):`${M}월 ${kind}.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
// v113: 급여 달마다 중간저장 — 넣은 파일 내용(세원·가치업)·고른 것·사람별 설정을 그 달(세원 파일 시작 달) 이름으로 DB erp_pay_months에 저장, 나중에 불러와 이어서 하기
// 같은 달 다시 저장하면 덮어씀. 가치업 '계좌' 칸은 저장 안 함. 저장 표가 없으면(SQL 설치 전) 안내만.
const PY_SITE='세원';let pySaved=null,pySavedBusy=false,pySavedErr='';
// v131: 자동 중간저장 — 고르거나 바꾸면 3초 뒤 저절로 저장(사용자 12-01 "자동저장되게"). 다른 사람·다른 기기가 저장해 둔 달은 덮어쓰지 않게,
// 그 달 저장본이 이미 있으면 이 화면에서 불러오거나 [중간저장]을 한 번 누른 뒤부터만 자동저장
const AUTO={own:new Set(),sig:{},t:{},at:{}};let pySaving=null; // v271: at = 이 화면이 아는 저장 시각
const autoHm=()=>{const d=new Date();return`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
function autoSaveLater(kind){clearTimeout(AUTO.t[kind]);AUTO.t[kind]=setTimeout(()=>autoSaveNow(kind).catch(e=>console.warn('자동저장',e)),3000)}
async function autoSaveNow(kind){
  if(kind==='py'){if(!pyS||pyDelBusy||pySavedErr||pySaved===null||currentTab!=='급여')return;const ym=pyYm(),key=PY_SITE+'|'+ym,sig=pySig();if(AUTO.sig[key]===sig)return;
    if(pySaved.some(x=>x.ym===ym)&&!AUTO.own.has(key)){pySaveMsg(`${+ym.slice(5)}월 저장본이 이미 있어 자동저장은 쉬고 있습니다. 저장본을 불러오거나 [중간저장]을 한 번 누르면 그다음부터 자동저장됩니다.`,'bad');return}
    return pySaveMonth(true)}
  if(!isSwTab()||!swB||!swG||swDelBusy||swGP!==swPlantNow()||swSavedErr||swSaved===null||swGenBusy||swBusy||swSavedSite!==swSite())return;const P=swB.plant||swPlantNow();if(P!==swPlantNow())return;
  const ym=swB.ym,key=swSite()+'|'+ym,sig=swSig();if(AUTO.sig[key]===sig)return;
  if(swSaved.some(x=>x.ym===ym)&&!AUTO.own.has(key)){swSaveMsg(`${+ym.slice(5)}월 저장본이 이미 있어 자동저장은 쉬고 있습니다. 저장본을 불러오거나 [중간저장]을 한 번 누르면 그다음부터 자동저장됩니다.`);return}
  return swSaveMonth(true)}
// v271: 사람 수만 보던 것을 내용까지 봄 — 사람 수가 같은 고친 파일을 다시 넣으면 저장이 안 되고, 다음에 불러오면 예전 가치업으로 돌아가던 문제
function pyHash(t){let h=5381;for(let i=0;i<t.length;i++)h=(h*33^t.charCodeAt(i))|0;return h}
function pyGHash(){return pyG?pyHash([...pyG.values()].map(g=>g.name+(g.hwa?'!':'')+Object.keys(g.days).sort().map(d=>d+pyIoKey(g.days[d])).join()).sort().join('|')):0}
function pySig(){const ym=pyYm();return JSON.stringify([ym,pyS?.file||'',pyHash(JSON.stringify((pyS?.ppl||[]).map(p=>[p.name,p.days]))),pyG?.size||0,pyGHash(),pyPrefOf(ym,pyS.from)])}
function swSig(){const P=swB.plant||swPlantNow();return JSON.stringify([swB.ym,swB.gen?'':swB.file+'|'+(swB.buf?.byteLength||0),swG?.size||0,swGHash(),swPrefOf(P,swB.ym)])}
function swGHash(){return swG?pyHash([...swG.values()].map(g=>g.key+(g.wage||'')+[...g.recs].map(([d,x])=>d+pyIoKey(x)).sort().join()).sort().join('|')):0}
function pyPack(v){if(v instanceof Date)return{$d:v.toISOString()};if(v instanceof Map){const o={$m:[...v.entries()].map(([k,x])=>[k,pyPack(x)])};if(v.raw)o.raw=pyPack(v.raw);return o}
  if(Array.isArray(v))return v.map(pyPack);if(v&&typeof v==='object'){const o={};for(const k in v)o[k]=pyPack(v[k]);return o}return v===undefined?null:v}
function pyUnpack(v){if(Array.isArray(v))return v.map(pyUnpack);if(v&&typeof v==='object'){if('$d' in v)return new Date(v.$d);if('$m' in v){const m=new Map(v.$m.map(([k,x])=>[k,pyUnpack(x)]));if(v.raw)m.raw=pyUnpack(v.raw);return m}
  const o={};for(const k in v)o[k]=pyUnpack(v[k]);return o}return v}
function pyYm(){return pyS?pyS.from.slice(0,7):''}
function pySaveMsg(t,k){const m=$('pySaveMsg');if(!m)return;m.textContent=t||'';m.className=k||''}
async function pyListSaved(){if(pySavedBusy)return;pySavedBusy=true;
  try{const {data,error}=await sb.from('erp_pay_months').select('ym,saved_by,saved_at').eq('site',PY_SITE).order('ym',{ascending:false});
    if(error)throw error;pySaved=data||[];pySavedErr=''}
  catch(e){pySaved=[];pySavedErr=/erp_pay_months|relation|schema cache|does not exist/i.test(e.message||'')?'중간저장 표가 아직 없습니다 (SQL 설치 필요)':'저장 목록을 못 불러왔습니다: '+(e.message||e)}
  pySavedBusy=false;pySaveUi();if(pyS)autoSaveLater('py')}
function pySaveUi(){const sel=$('pySaved');if(!sel)return;if(pySaved===null){pyListSaved();return}
  const cur=sel.value,ym=pyYm(),f=t=>{const d=new Date(t);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
  sel.innerHTML=`<option value="">${pySaved.length?'저장한 달 고르기':'저장한 달 없음'}</option>`+pySaved.map(x=>`<option value="${esc(x.ym)}">${esc(x.ym.slice(0,4))}년 ${+x.ym.slice(5)}월 · ${esc(f(x.saved_at))}${x.saved_by?' '+esc(x.saved_by):''}</option>`).join('');
  if(cur&&pySaved.some(x=>x.ym===cur))sel.value=cur;
  $('pySave').disabled=!pyS||!!pySavedErr;$('pySave').textContent=ym?`${+ym.slice(5)}월 중간저장`:'이 달 중간저장';$('pyLoadSaved').disabled=!pySaved.length;
  mbRender('py',pySaved,ym);if(pySavedErr)pySaveMsg(pySavedErr,'bad')}
function pyPrefOf(ym,from){const p=pyPref(),dec={};Object.entries(p.dec||{}).forEach(([k,v])=>{if(k.startsWith(from+'|'))dec[k]=v});
  return{dec,pair:p.pair||{},hol:p.hol||null,trd:Object.fromEntries(Object.entries(p.trd||{}).filter(([d])=>d.startsWith(ym))),nwd:Object.fromEntries(Object.entries(p.nwd||{}).filter(([k])=>k.split('|').pop().startsWith(ym))),jung:p.jung||'',per:p.per||{},mon:(p.mon||{})[ym]||{}}}
function pyNoAccount(g){if(!g?.raw)return; // 가치업 원본 줄에서 계좌 칸 비우기
  g.raw.forEach(rw=>{const idx=(rw.H||[]).map((h,i)=>/계좌/.test(String(h??''))?i:-1).filter(i=>i>=0);if(!idx.length)return;rw.rows.forEach(r=>idx.forEach(i=>{if(r)r[i]=null}))})}
async function pySaveMonth(auto){if(pyDelBusy)return;while(pySaving)await pySaving.catch(()=>{});if(pyDelBusy)return;const q=pySaveMonth0(auto);pySaving=q;try{return await q}finally{if(pySaving===q)pySaving=null}}
async function pySaveMonth0(auto){if(!pyS)return;const ym=pyYm(),key=PY_SITE+'|'+ym,sig=pySig();
  if(!auto&&!AUTO.own.has(key)&&pySaved?.some(x=>x.ym===ym)&&!confirm(`${+ym.slice(5)}월은 이미 저장돼 있습니다. 지금 내용으로 덮어쓸까요?`))return;
  // v271: 다른 컴퓨터·다른 창에서 그 사이 저장했으면 저절로 덮어쓰지 않음
  if(AUTO.own.has(key)&&AUTO.at[key]){const {data:c}=await sb.from('erp_pay_months').select('saved_at,saved_by').eq('site',PY_SITE).eq('ym',ym).maybeSingle();
    if(c&&+new Date(c.saved_at)!==+new Date(AUTO.at[key])){if(auto){AUTO.own.delete(key);pySaveMsg(`다른 화면에서 ${+ym.slice(5)}월을 저장했습니다${c.saved_by?` (${c.saved_by})`:''}. 덮어쓰지 않게 자동저장을 멈췄습니다. 불러오거나 [중간저장]을 눌러 주세요.`,'bad');return}
      if(!confirm(`${+ym.slice(5)}월을 다른 화면에서 저장했습니다${c.saved_by?` (${c.saved_by})`:''}. 지금 내용으로 덮어쓸까요?`))return}}
  pyNoAccount(pyG);
  const data={v:1,s:pyPack(pyS),g:pyG?pyPack(pyG):null,nameS:$('pyNameS').textContent,nameG:pyG?$('pyNameG').textContent:'',pref:pyPrefOf(ym,pyS.from),dgsum:!pyG&&pyGKeep?.ym===ym?pyGKeep.sum:pyDgSum(),...(!pyG&&pyGOff===ym?{gDel:true}:{})},at=new Date().toISOString();
  pySaveMsg(auto?'자동 저장하는 중…':'저장하는 중…');$('pySave').disabled=true;
  try{const {error}=await sb.from('erp_pay_months').upsert({site:PY_SITE,ym,data,saved_by:myAccount?.name||null,saved_at:at},{onConflict:'site,ym'});if(error)throw error;
    AUTO.own.add(key);AUTO.at[key]=at;AUTO.sig[key]=sig;pySaved=null;await pyListSaved();$('pySaved').value=ym;pySaveMsg(auto?`✓ 자동 저장됨 ${autoHm()}`:`✓ ${+ym.slice(5)}월 저장했습니다 · 이제 바꿀 때마다 자동 저장`,'ok')}
  catch(e){pySaveMsg('저장 못 함: '+(/erp_pay_months|relation|schema cache/i.test(e.message||'')?'중간저장 표가 아직 없습니다 (SQL 설치 필요)':(e.message||e)),'bad');$('pySave').disabled=false}}
async function pyLoadMonth(skip){const ym=$('pySaved').value;if(!ym)return pySaveMsg('불러올 달을 고르세요','bad');
  if(pyS&&!skip&&!confirm(`지금 화면 내용 대신 ${+ym.slice(5)}월 저장본을 불러올까요? (저장 안 한 고친 것은 사라집니다)`))return;
  pySaveMsg('불러오는 중…');
  try{const {data,error}=await sb.from('erp_pay_months').select('data,saved_at,saved_by').eq('site',PY_SITE).eq('ym',ym).maybeSingle();if(error)throw error;if(!data)throw new Error('저장본이 없습니다');
    const D=data.data||{};pyS=pyUnpack(D.s);pyG=D.g?pyUnpack(D.g):null;pyGOff=!pyG&&D.gDel?ym:null;pyGKeep=pyGOff&&D.dgsum?{ym,sum:D.dgsum}:null;AUTO.own.add(PY_SITE+'|'+ym);AUTO.at[PY_SITE+'|'+ym]=data.saved_at;
    const p=pyPref(),q=D.pref||{};p.dec=p.dec||{};Object.keys(p.dec).forEach(k=>{if(k.startsWith(pyS.from+'|'))delete p.dec[k]});Object.assign(p.dec,q.dec||{});
    p.pair={...(p.pair||{}),...(q.pair||{})};if(q.hol)p.hol=q.hol;p.trd=Object.fromEntries(Object.entries(p.trd||{}).filter(([d])=>!d.startsWith(ym)));Object.assign(p.trd,q.trd||{});p.nwd=Object.fromEntries(Object.entries(p.nwd||{}).filter(([k])=>!k.split('|').pop().startsWith(ym)));Object.assign(p.nwd,q.nwd||{});if(q.jung)p.jung=q.jung;p.per={...(p.per||{}),...(q.per||{})};p.mon=p.mon||{};p.mon[ym]=q.mon||{};pySavePref(p);
    $('pyNameS').textContent=D.nameS||`✓ ${pyS.file||'세원 파일'} · ${pyS.ppl.length}명`;$('pyNameG').textContent=pyG?(D.nameG||`✓ 가치업 · ${pyG.size}명`):'눌러서 고르거나 끌어다 놓기 (여러 개 가능)';
    AUTO.sig[PY_SITE+'|'+ym]=pySig();pyMsg('');renderPayView();pySaveMsg(`✓ ${+ym.slice(5)}월 저장본을 불러왔습니다 (${(()=>{const d=new Date(data.saved_at);return`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`})()} 저장${data.saved_by?' · '+data.saved_by:''})`,'ok')}
  catch(e){pySaveMsg('불러오지 못함: '+(e.message||e),'bad')}}
$('pySave').onclick=()=>pySaveMonth();
$('pyLoadSaved').onclick=()=>pyLoadMonth();
// ===== v115: 삼우 1·2공장 근태표 자동작성 — 사용자 VBA 매크로(근태표_자동작성_삼우1_삼우2ver1_30) 규칙을 그대로 옮김 =====
// 올린 그 달 삼우 파일(근태표·근태표1~3)에 가치업 출퇴근을 넣고, 공휴일 유급·주휴·빠진 날 「?」를 채운 뒤 같은 파일 모양으로 돌려줌(다른 시트·서식·수식은 그대로, 수식 값은 미리 계산).
// 매크로와 다른 점(삼우 1~10월 실제 파일에 맞춤, 사용자 12-01): ①날짜 줄·요일 줄은 글자 말고 내용으로 찾음(9·10월 파일은 두 줄이 바뀌어 있음) ②공휴일은 분홍색 대신 공휴일 목록(+공휴일 시트·분홍 머리칸), 화면에서 고침
// ③토요일 공휴일은 유급 없이 공휴일 계산(특근 8+특근잔업) ④주휴: 지난달에 걸친 첫 주도 줌(지난달 날은 가치업 기록으로 확인), 퇴사일 지난 일요일·입사 전 주는 안 줌 ⑤입사 전 날은 유급·「?」 안 넣음 ⑥가치업 두 달치 중 고른 달 기록만 씀
const SW_KEY='erp_sw_pref',SW_SHEETS=['근태표','근태표1','근태표2','근태표3','근태표 (1)','근태표 (2)'],SW_HOL_EXTRA=['2026-05-01','2026-07-17'],SW_PINK='FCE4D6';
let swB=null,swG=null,swRes=null,swBusy=false,swTab='grid';
function swPref(){try{return JSON.parse(localStorage.getItem(SW_KEY)||'{}')}catch{return{}}}
function swSavePref(p){try{localStorage.setItem(SW_KEY,JSON.stringify(p))}catch{}}
function swMsg(t,bad){const m=$('swMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
const swNorm=s=>String(s??'').replace(/[\s\t]/g,'').toLowerCase();
const swRD=ms=>ms<=0?0:Math.floor(ms/18e5)*0.5; // 시간(ms)을 0.5시간 단위로 내림
const swMin=(a,b)=>Math.floor(+b/6e4)-Math.floor(+a/6e4); // VBA DateDiff("n")
const swAt=(d,h,add=0)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()+add,h,0,0);
const swYmd=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// 엑셀 칸 값 → 날짜(YYYY-MM-DD): 일련번호, 2026.10.31, 26.10.01, 2026-06-05
function swToYmd(v){if(v==null||v==='')return null;if(v instanceof Date)return swYmd(v);if(typeof v==='number'&&v>20000&&v<80000){const d=new Date(Date.UTC(1899,11,30)+Math.round(v)*864e5);return`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-${String(d.getUTCDate()).padStart(2,'0')}`}
  const m=String(v).match(/(\d{2,4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);if(!m)return null;const y=m[1].length===2?2000+ +m[1]:+m[1];return`${y}-${String(+m[2]).padStart(2,'0')}-${String(+m[3]).padStart(2,'0')}`}
// 가치업 시트 이름 → 이름·부서 (매크로 ExtractEmployeeName / ExtractDeptName)
function swSplitName(sheetName){let s=String(sheetName||'');const p=s.indexOf('_');if(p>=0)s=s.slice(0,p);s=s.replace(/삼우\s*[12]\s*공장/g,'').replace(/^\s*(세원|삼우)\s+/,'').trim();
  let arr=null;if(s.includes(' - '))arr=s.split(' - ');else if(s.includes('-'))arr=s.split('-');else if(s.includes(' '))arr=s.split(' ');
  if(arr){arr=arr.map(x=>x.trim()).filter(Boolean);if(!arr.length)return{name:'',dept:''};return{name:arr[0],dept:arr.length>1?arr[arr.length-1]:''}}return{name:s.trim(),dept:''}}
// 칸 값(계산된 값 포함) 읽기
function swCellV(x,ref,sst){const m=ref.match(/^([A-Z]+)(\d+)$/),rw=x.rows.get(+m[2]);if(!rw)return null;let c=null;for(const k of rw.children)if(k.getAttribute('r')===ref){c=k;break}if(!c)return null;
  const t=c.getAttribute('t');if(t==='inlineStr')return c.textContent;const ve=[...c.children].find(k=>k.localName==='v');if(!ve)return null;const v=ve.textContent;
  if(t==='s')return sst[+v]??'';if(t==='str'||t==='e')return v;if(t==='b')return v==='1';return v===''?null:+v}
// 칸 바탕색(rgb 6자리) — 매크로 IsPinkPaidLeaveCell
function swFillOf(st,s){if(s==null)return'';const xf=st.xfs[+s];if(!xf)return'';const f=st.fills[+(xf.getAttribute('fillId')||0)];const pf=f&&[...f.children].find(k=>k.localName==='patternFill');if(!pf||pf.getAttribute('patternType')!=='solid')return'';const fg=[...pf.children].find(k=>k.localName==='fgColor');return(fg?.getAttribute('rgb')||'').slice(-6).toUpperCase()}
function swStyles(xml){const d=new DOMParser().parseFromString(xml,'application/xml'),ns=d.documentElement.namespaceURI,q=t=>d.getElementsByTagNameNS(ns,t)[0];return{d,ns,fills:[...q('fills').children],xfs:[...q('cellXfs').children],q}}
// 시트 이름 → 파일 경로
async function swPaths(zip){const wbx=await zip.file('xl/workbook.xml').async('string'),rel=await zip.file('xl/_rels/workbook.xml.rels').async('string');
  const rid={};rel.replace(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g,(_,i,t)=>{rid[i]=t.replace(/^\/?xl\//,'')});
  const path={};wbx.replace(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g,(_,n,i)=>{path[n.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>')]='xl/'+rid[i]});return{path,wbx}}
// ① 삼우 파일 읽기: 근태표 시트마다 날짜 줄·요일 줄·날짜 칸·사람(8줄씩)
async function swLoadBook(f){if(!/\.xlsx$|\.xlsm$/i.test(f.name))throw new Error('삼우 파일은 .xlsx 로 올려 주세요. (.xls 파일이면 엑셀에서 「다른 이름으로 저장 → Excel 통합 문서(.xlsx)」로 저장)');
  await pyZipLib();const buf=await f.arrayBuffer(),zip=await JSZip.loadAsync(buf),{path}=await swPaths(zip);
  const sst=pySst(await zip.file('xl/sharedStrings.xml')?.async('string')),st=swStyles(await zip.file('xl/styles.xml').async('string'));
  const sheets=[],holSheet=[];
  for(const name of SW_SHEETS){if(!path[name])continue;const x=new PyXS(await zip.file(path[name]).async('string')),V=ref=>swCellV(x,ref,sst);
    let dayRow=0,wdRow=0;for(let r=1;r<=20;r++){const g=String(V('G'+r)??'').trim();let n=0,w=0;for(let c=7;c<=40;c++){const v=V(xlCol(c)+r);if(typeof v==='number'&&v>=1&&v<=31)n++;else if(/^[일월화수목금토]/.test(String(v??'').trim()))w++}
      if(!dayRow&&n>=20)dayRow=r;else if(!wdRow&&w>=20)wdRow=r;if(g==='출근')break}
    if(!dayRow||!wdRow)continue;const cols=new Map();for(let c=7;c<=40;c++){const v=V(xlCol(c)+dayRow);if(typeof v==='number'&&v>=1&&v<=31&&!cols.has(v))cols.set(v,c)}
    const emps=[];for(const r of [...x.rows.keys()].sort((a,b)=>a-b)){if(r<=wdRow||String(V('G'+r)??'').trim()!=='출근')continue;
      const name=String(V('B'+r)??'').trim(),v=[];for(let i=0;i<6;i++){const o={};cols.forEach((c,d)=>{const ref=xlCol(c)+(r+i),val=V(ref);o[d]=val==null?'':typeof val==='number'?val:String(val).trim();if(i===0){o['s'+d]=x.s(ref)}});v.push(o)}
      emps.push({sheet:name?name:'',sh:name,row:r,name,dept:String(V('D'+r)??'').trim(),hire:swToYmd(V('E'+r)),retire:swToYmd(V('F'+r)),v,pink:new Set([...cols.keys()].filter(d=>swFillOf(st,v[0]['s'+d])===SW_PINK))})}
    emps.forEach(e=>e.sh=name);
    const pinkHead=[...cols.entries()].filter(([d,c])=>swFillOf(st,x.s(xlCol(c)+wdRow))===SW_PINK||swFillOf(st,x.s(xlCol(c)+dayRow))===SW_PINK).map(([d])=>d);
    const wd={};cols.forEach((c,d)=>{wd[d]=String(V(xlCol(c)+wdRow)??'').trim().slice(0,1)});
    sheets.push({name,dayRow,wdRow,cols,emps,pinkHead,wd})}
  if(!sheets.length)throw new Error('근태표(근태표·근태표1~3) 시트를 찾지 못했습니다. 삼우 근태 파일이 맞는지 확인해 주세요.');
  if(path['공휴일']){const x=new PyXS(await zip.file(path['공휴일']).async('string'));x.rows.forEach((rw,r)=>{const v=swToYmd(swCellV(x,'A'+r,sst));if(v)holSheet.push(v)})}
  const mm=f.name.match(/(20\d\d)\s*년\s*0?(\d{1,2})\s*월/)||f.name.match(/(\d{2})\s*년\s*0?(\d{1,2})\s*월/),plant=/2\s*공장/.test(f.name)?'2':/1\s*공장/.test(f.name)?'1':/출하반/.test(f.name)?'c':/포장반/.test(f.name)?'p':'';
  let ym=mm?`${mm[1].length===2?'20'+mm[1]:mm[1]}-${String(+mm[2]).padStart(2,'0')}`:'';
  if(!ym){const m1=f.name.match(/(?:^|\D)0?(\d{1,2})\s*월/),n=new Date();if(m1&&+m1[1]>=1&&+m1[1]<=12){const y=+m1[1]>n.getMonth()+1?n.getFullYear()-1:n.getFullYear();ym=`${y}-${String(+m1[1]).padStart(2,'0')}`}else{n.setMonth(n.getMonth()-1);ym=swYmd(n).slice(0,7)}}
  return{file:f.name,buf,sheets,holSheet,ym,plant,dh:swIsDh(plant)}}
// ② 가치업 근무기록 읽기 (시트=사람, 3줄부터 A 날짜 · D 출근 · E 퇴근)
async function swLoadG(files,into){let n=0;for(const f of files){const sh=await pyRows(f);for(const s of sh){const rows=s.rows||[];const recs=[];let wage=0;
    for(let i=2-(s.r0||0);i<rows.length;i++){const r=rows[i]||[],c0=s.c0||0,A=r[0-c0],D=r[3-c0],E=r[4-c0];if(A==null||A===''||D==null||D===''||E==null||E==='')continue;
      const d=A instanceof Date?A:typeof A==='number'?new Date(Date.UTC(1899,11,30)+A*864e5):pyDate(A);const i0=D instanceof Date?D:pyDate(D),o0=E instanceof Date?E:pyDate(E);if(!d||!i0||!o0||isNaN(d)||isNaN(i0)||isNaN(o0))continue;
      const day=A instanceof Date||typeof A!=='number'?swYmd(new Date(d.getTime()+30000)):swToYmd(A);{const k=r.findIndex(v=>String(v??'').trim()==='시급'),w=k>=0?swNum(r[k+1]):0;if(w>0)wage=w}recs.push({d:day,i:new Date(i0.getTime()+500-((i0.getTime()+500)%1000)),o:new Date(o0.getTime()+500-((o0.getTime()+500)%1000))})}
    if(!recs.length)continue;const isDh=dhSheet(s.name),nm=isDh?dhSplitName(s.name):swSplitName(s.name);if(!nm.name)continue;
    if(/^none$/i.test(nm.dept||''))nm.dept='';const key=isDh?String(s.name).replace(/_[\d\s-]{8,}$/,'').trim():s.name.split('_')[0].trim(),pl=(s.name.match(/삼우\s*([12])\s*공장/)||[])[1]||'';
    // v120: 같은 사람이 시트 두 개(예 「무하메드 None」 9월 · 「무하메드 도금」 10월)면 하나로 합침
    const same=[...into.values()].find(x=>x.key!==key&&swNorm(x.name)===swNorm(nm.name)&&((x.src.match(/삼우\s*([12])\s*공장/)||[])[1]||'')===pl);
    const g=into.get(key)||same||{key,src:s.name,name:nm.name,dept:nm.dept,recs:new Map()};if(!g.dept&&nm.dept)g.dept=nm.dept;if(wage)g.wage=wage;recs.forEach(x=>g.recs.set(x.d,x));into.set(g.key,g);n++}}
  return n}
// v120: 이 달 삼우 파일이 없으면 기본 틀(public/tpl/samwoo1·2.xlsx = 26년 10월 파일에서 사람·값·메모를 지운 빈 틀)에
// 가치업 그 공장 사람(+ERP 직원 목록의 입사일·퇴사일·성별)을 넣어 그 달 파일을 만듦. 날짜·요일·공휴일 색·날수(AN6)·글상자 월도 그 달로.
const SW_TPL_ROWS={'1':16,'2':31};let swGenBusy=false;
function isSwTab(){return currentTab==='삼우근태1'||currentTab==='삼우근태2'||currentTab==='대한근태'||currentTab==='대한근태c'||currentTab==='대한근태p'}
let dhTeamSel=(()=>{try{return localStorage.getItem('erp_dh_team')==='p'?'p':'c'}catch(e){return'c'}})(); // v127: 급여 메뉴 '대한전선' 하나 — 안에서 출하반·포장반 고름(사용자 12-01) // v123: 삼우 1·2공장 메뉴 따로
const swBy={};const SW_NAMEB0='삼우에서 받은 스캔 PDF를 넣으세요 (엑셀 근태표도 됨)';
// v125: 대한전선 근태내역서 (출하반·포장반) — 삼우 근태표 화면을 같이 씀. plant 'c'=출하반 'p'=포장반
const DH_TEAM={c:'출하반',p:'포장반'};function swIsDh(pl){return pl==='c'||pl==='p'}
function dhSheet(n){return/대한전선|매니저/.test(String(n||''))}
function dhSplitName(n){let s=String(n||'').replace(/_[\d\s-]{8,}$/,'').replace(/대한전선/g,' ').trim();let paren='';s=s.replace(/\(([^)]*)\)/g,(m,x)=>{paren=x;return' '}).trim();
  const tok=s.split(/\s+/).filter(Boolean),title=[];let name='';const isT=x=>/^(선임)?매니저(님)?$|^대표(님)?$|^님$|^\d{2}\.\d{2}\.\d{2}$/.test(x);
  const rest=[];tok.forEach(x=>{if(isT(x)){if(!/^\d/.test(x))title.push(x.replace(/님$/,''));return}const m=x.match(/^([가-힣]{2,4}?)(선임매니저|매니저|대표)?님?$/);if(m&&/[가-힣]/.test(x)&&!/포장|산전|통신|절단|소재|초고압|사무|애나멜|HFIX|SCR|마킹/.test(x)){name=m[1];if(m[2])title.push(m[2])}else rest.push(x)});
  return{name,dept:[...rest,paren].filter(Boolean).join(' ')||title.join(' '),title:title.join(' ')}}
function dhDeptName(d){d=String(d||'');return/통신/.test(d)?'통신':/애나멜|소재/.test(d)?'소재':/초고압/.test(d)?'초고압':/마킹/.test(d)?'마킹':/포장/.test(d)?'포장':/매니저/.test(d)?'매니저':'산전'}
function dhTeamOf(g){const nm=swNorm(g.name),e=employees.find(x=>siteOf(x)==='대한전선'&&swNorm(x.name)===nm);if(!e&&!/대한전선|매니저/.test(g.src||'')||/삼우|세원/.test(g.src||''))return'';
  const d=String(g.dept||'')+' '+String(g.title||'')+' '+String(g.src||'');if(/사무|대표/.test(d))return'';return/포장|마킹/.test(d)||/포장|마킹/.test(String(e?.department||''))?'p':'c'}
function swGOk(g,plant){if(swIsDh(plant))return dhTeamOf(g)===plant;const gp=swGPlant(g);return!(gp&&gp!==plant)}
function swPlantNow(){return currentTab==='대한근태'?dhTeamSel:currentTab==='대한근태c'?'c':currentTab==='대한근태p'?'p':currentTab==='삼우근태2'?'2':currentTab==='삼우근태1'?'1':currentCompany==='삼우2공장'?'2':currentCompany==='삼우1공장'?'1':(swB?.plant||'1')}
// v139: 공장은 ERP 직원 목록(삼우1·2공장)이 먼저, 없으면 가치업 시트 이름 (노영규: ERP 2공장인데 1공장에 들어간 문제)
// v145: 내국인은 삼우가 30분 연장도 쳐 줌 → 잔업 0.5 안 지움 (ERP 직원 목록에서 이름으로 찾음, 못 찾으면 외국인처럼 지움)
function swLocal(name){const nm=swNorm(name||'');const L=nm?employees.filter(x=>swNorm(x.name)===nm&&/^삼우/.test(String(siteOf(x)))):[];return L.length>0&&L.every(x=>!isForeign(x))}
function swGPlant(g){const nm=swNorm(g.name||''),ps=nm?[...new Set(employees.filter(x=>swNorm(x.name)===nm).map(x=>(String(siteOf(x)).match(/^삼우\s*([12])\s*공장/)||[])[1]).filter(Boolean))]:[];if(ps.length===1)return ps[0];return(String(g.src||'').match(/삼우\s*([12])\s*공장/)||[])[1]||''}
function swAutoYm(plant){const cnt=new Map();(swG?[...swG.values()]:[]).forEach(g=>{if(!swGOk(g,plant))return;g.recs.forEach((r,d)=>{const k=d.slice(0,7);cnt.set(k,(cnt.get(k)||0)+1)})});
  const n=new Date();n.setDate(1);n.setMonth(n.getMonth()-1);const prev=swYmd(n).slice(0,7);if(cnt.get(prev))return prev;return[...cnt.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||prev}
const swYYMMDD=s=>s?`${String(s).slice(2,4)}.${String(s).slice(5,7)}.${String(s).slice(8,10)}`:'';
function swGender(v){v=String(v||'').trim();return/^(남|m|male)/i.test(v)?'남':/^(여|f|female)/i.test(v)?'여':v}
const swNum=v=>{if(typeof v==='number')return isFinite(v)?v:0;const n=+String(v??'').replace(/[^\d.]/g,'');return isFinite(n)?n:0}; // v130: '10,320원' 같은 글자 시급도 숫자로
// v132: 부서는 ERP 직원 부서가 먼저. 없을 때만 가치업 시트 이름의 부서를 쓰고, 끝에 붙은 숫자(입사일 등 '출하26'·'3')는 뗌 (사용자 12-02)
/* v158: 부서는 지난달 청구(삼우 청구내역서 → 도급직 파일) 우선, 없을 때만 ERP. ERP와 다르면 바꾸지 않고 「다름」만 알림 (사용자 12-02 「전 청구 부서 우선, 다르면 알려주고」) */
const swDeptPrev=(plant,nm,dgFirst)=>{const p=swPref(),a=(((p.set||{})[plant]||{})[nm]||{}).dept,b=(((p.dg||{})[plant]||{})[nm]||{}).d;return String((dgFirst?b||a:a||b)||'').trim()}; // 삼우 파일은 지난달 삼우 청구내역서, 도급직 파일은 지난달 도급직 파일 먼저
const swDeptDiff=(a,b)=>{a=swNorm(a||'');b=swNorm(b||'');return !!(a&&b&&!a.includes(b)&&!b.includes(a))}; // 「도금 중경」과 「도금」처럼 한쪽이 더 자세한 건 같은 부서로 봄
const swDeptClean=d=>{d=String(d||'').replace(/\s*[\d.\-]+$/,'').trim();return /^none$/i.test(d)?'':d};
function swPeople(plant,ym){const out=[],dh=swIsDh(plant),site=dh?'대한전선':`삼우${plant}공장`,end=`${ym}-31`;
  (swG?[...swG.values()]:[]).forEach(g=>{if(!swGOk(g,plant))return;if(![...g.recs.keys()].some(k=>k.startsWith(ym+'-')))return;
    const nm=swNorm(g.name),e=employees.find(x=>siteOf(x)===site&&swNorm(x.name)===nm)||(dh?null:employees.find(x=>String(siteOf(x)).startsWith('삼우')&&swNorm(x.name)===nm));
    const td=String(e?.termination_date||'').slice(0,10),ed=td&&td<=end?td:''; // v127: 직원 퇴사일 칸은 termination_date (예전엔 없는 end_date를 봐서 퇴사자도 퇴사 뒤 날짜가 「?」였음)
    const st=((swPref().set||{})[plant]||{})[nm]||{},korGuess=e?!String(e.visa||'').trim():/^[가-힣]{3}$/.test(g.name)&&/^[김이박최정강조윤장임한오서신권황안송류유홍전고문양손배백허남심노하곽성차주우구민진나엄원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예봉경사부황보]/.test(g.name);
    out.push({name:g.name,erpDept:dh?'':String(e?.department||'').trim(),prevDept:dh?'':swDeptPrev(plant,nm),dept:dh?dhDeptName(e?.department||g.dept||g.title):swDeptPrev(plant,nm)||((/슬리터/.test(g.dept||'')&&!/슬리터/.test(e?.department||''))?swDeptClean(g.dept):(String(e?.department||'').trim()||swDeptClean(g.dept))),hire:e?.hire_date?String(e.hire_date).slice(0,10):'',end:ed,gender:swGender(e?.gender),wage:+st.g||swNum(e?.hourly_wage)||g.wage||'',emp:!!e,
      kor:st.kor??korGuess,dorm:st.dorm??true,aa:+st.aa||0,ac:+st.ac||0,h:+st.h||0,set:!!Object.keys(st).length})});
  // v151: 가치업에 없지만 삼우 PDF에 있는 사람을 사용자가 「근태표에 넣기」로 고른 경우 (예: 2공장 제우스)
  if(!dh)((swPref().pdfAdd||{})[plant+'|'+ym]||[]).forEach(name=>{const nm=swNorm(name);if(out.some(o=>swNorm(o.name)===nm))return;const e=employees.find(x=>siteOf(x)===site&&swNorm(x.name)===nm)||employees.find(x=>String(siteOf(x)).startsWith('삼우')&&swNorm(x.name)===nm);
    const td=String(e?.termination_date||'').slice(0,10),st=((swPref().set||{})[plant]||{})[nm]||{};out.push({name,erpDept:String(e?.department||'').trim(),prevDept:swDeptPrev(plant,nm),dept:swDeptPrev(plant,nm)||String(e?.department||'').trim(),hire:e?.hire_date?String(e.hire_date).slice(0,10):'',end:td&&td<=end?td:'',gender:swGender(e?.gender),wage:+st.g||swNum(e?.hourly_wage)||'',emp:!!e,kor:st.kor??(e?!String(e.visa||'').trim():false),dorm:st.dorm??true,aa:+st.aa||0,ac:+st.ac||0,h:+st.h||0,set:!!Object.keys(st).length,pdf:true})});
  out.sort((a,b)=>(a.hire||'9999').localeCompare(b.hire||'9999')||a.name.localeCompare(b.name,'ko'));return out}
async function swMakeBook(plant,ym){await pyZipLib();const dh=swIsDh(plant);const res=await fetch(`tpl/${dh?'daehan':'samwoo'+plant}.xlsx?v=erp251`);if(!res.ok)throw new Error('기본 틀을 불러오지 못했습니다. 새로고침 후 다시 해 주세요.');
  const zip=await JSZip.loadAsync(await res.arrayBuffer()),{path}=await swPaths(zip);const Y=+ym.slice(0,4),M=+ym.slice(5),last=new Date(Y,M,0).getDate(),W='일월화수목금토',MM=String(M).padStart(2,'0');
  const saved=(swPref().hol||{})[plant+'|'+ym],hol=new Set(saved||[...PY_HOL,...SW_HOL_EXTRA].filter(d=>d.startsWith(ym+'-')));
  const ppl=swPeople(plant,ym),SD=swStyles(await zip.file('xl/styles.xml').async('string'));
  const names=SW_SHEETS.filter(n=>path[n]),WS={};for(const n of names)WS[n]=new PyXS(await zip.file(path[n]).async('string'));
  // v126: 틀(26년 10월)의 칸 모양 3가지를 줄마다 가져옴 — H=1일(목) 평일 · K=4일(일) 일요일·공휴일(빨간 글씨·주황 칠) · Q=10일(토) 토요일(파란 칠·검정 글씨)
  // 예전엔 J(3일 토·개천절) 색을 모든 주말에 칠해서 토요일이 빨갛게, 틀에서 공휴일이던 날은 평일인데도 빨간 글씨가 남았음
  // v127: 토·일 색을 세원 파일과 똑같이 통일 — 토요일 하늘색(v142부터 D9E1F2)·검정 글씨, 일요일·공휴일 살구색(FFCC99)·빨간 글씨 (사용자 12-01 "색상은 전부 통일")
  const addFill=rgb=>{const fe=SD.q('fills'),f=SD.d.createElementNS(SD.ns,'fill'),pf=SD.d.createElementNS(SD.ns,'patternFill'),fg=SD.d.createElementNS(SD.ns,'fgColor'),bg=SD.d.createElementNS(SD.ns,'bgColor');pf.setAttribute('patternType','solid');fg.setAttribute('rgb',rgb);bg.setAttribute('indexed','64');pf.appendChild(fg);pf.appendChild(bg);f.appendChild(pf);fe.appendChild(f);fe.setAttribute('count',fe.children.length);return String(fe.children.length-1)};
  const UF={b:addFill('FFD9E1F2'),r:addFill('FFFFCC99')};
  const fc2=new Map(),restyle=(s,ps,cls)=>{s=s||'0';ps=ps||'0';const k=s+'|'+ps+'|'+cls;if(fc2.has(k))return fc2.get(k);const xf=SD.xfs[+s],px=SD.xfs[+ps];if(!xf||!px){fc2.set(k,s);return s}
    let fi=px.getAttribute('fillId')||'0';const fo=px.getAttribute('fontId')||'0';if(fi!=='0'&&UF[cls])fi=UF[cls];if((xf.getAttribute('fillId')||'0')===fi&&(xf.getAttribute('fontId')||'0')===fo){fc2.set(k,s);return s}
    const n=xf.cloneNode(true);n.setAttribute('fillId',fi);n.setAttribute('fontId',fo);n.setAttribute('applyFill','1');n.setAttribute('applyFont','1');const xe=SD.q('cellXfs');xe.appendChild(n);xe.setAttribute('count',xe.children.length);SD.xfs.push(n);const id=String(xe.children.length-1);fc2.set(k,id);return id};
  const cap=dh?names.length*10:Math.min(names.length*10,SW_TPL_ROWS[plant]||99),fmtD=d=>dh?String(d).slice(0,10).replace(/-/g,'.'):swYYMMDD(d);
  names.forEach((n,si)=>{const x=WS[n],PR={};for(let r=4;r<=86;r++)PR[r]={n:x.s('H'+r),r:x.s('K'+r),b:x.s('Q'+r)};
    for(let d=1;d<=31;d++){const col=xlCol(6+d),w=new Date(Y,M-1,d).getDay(),ok=d<=last,hd=hol.has(`${ym}-${String(d).padStart(2,'0')}`),cls=!ok?'n':(w===0||hd)?'r':w===6?'b':'n';
      x.set(col+(dh?'6':'5'),ok?d:'');x.set(col+(dh?'5':'6'),ok?W[w]:'');for(let r=4;r<=86;r++){const c=x.cell(col+r);c.setAttribute('s',restyle(c.getAttribute('s'),PR[r][cls],cls))}} // 대한전선 틀은 5줄=요일·6줄=날짜
    x.set('AN6',last);x.hideCols(8+last,38); // v127: 빈 날짜 열 숨김
    for(let k=0;k<10;k++){const i=si*10+k,pp=i<cap?ppl[i]:null,r=7+k*8;if(!pp)continue;x.set('B'+r,pp.name);if(pp.gender)x.set('C'+r,pp.gender);if(pp.dept)x.set('D'+r,pp.dept);if(pp.hire)x.set('E'+r,fmtD(pp.hire));if(pp.end)x.set('F'+r,fmtD(pp.end))}
    zip.file(path[n],x.xml())});
  const BN='청구내역서(생산직)';if(path[BN]){const bx=new PyXS(await zip.file(path[BN]).async('string'));
    // v120 수당 규칙(5~10월 파일에서 찾음): J 결근·무급 일수 = 근태표 결근+무급 / 기숙사비 AD = 결근·무급 없으면 10만, 있으면 10만÷208×(208−8×일수), 그 달 입사는 10만÷208×평일근로시간, 그 달 퇴사는 없음
    // 만근수당 AE = 한국인 시급×209÷12(매달), 외국인 결근·무급 없으면 시급×8 (그 달 입사·퇴사는 없음) / 나이프·우수수당·직책시급은 사람별 설정
    const mS=ym+'-01',mE=`${ym}-${String(last).padStart(2,'0')}`;
    /* v156: 만근시간 = (그 달 날수 − 토요일 수)×8 (사용자 12-02 「그달 만근시간」, 바탕화면 파일: 26년 2월 192·3월 216·7월 216, 나머지 208) → 맨 위 만근시간 칸에 넣고 기숙사비 = INT(10만÷만근시간×근무시간) */
    let sat=0;for(let d=1;d<=last;d++)if(new Date(Y,M-1,d).getDay()===6)sat++;const MH=(last-sat)*8,mhC=plant==='2'?'Y2':'AE2';bx.set(mhC,MH);const MHr='$'+mhC.replace('2','')+'$2';
    /* v156: 내국인 설·추석 상여 (사용자 12-02 「내국인 추석,설날 상여 넣어야해」) = 한국인·입사 3개월 이상, INT(삼우 시급×209×45%(설)·35%(추석)). 바탕화면 파일: 2공장 AB 「설상여/추석상여」 칸(26년 2월 노영규·김용신), 1공장 AC 「성과수당」 칸 */
    const bonus=DG_SEOL[Y]===M?0.45:DG_CHUSEOK[Y]===M?0.35:0,bC=plant==='2'?'AB':'AC';if(bonus&&plant==='2')bx.set('AB7',DG_SEOL[Y]===M?'설상여':'추석상여');
    for(let i=0;i<cap;i++){const pp=ppl[i],r=8+i;if(!pp)break;if(pp.dept)bx.set('B'+r,pp.dept);bx.set('C'+r,pp.name);if(pp.gender)bx.set('D'+r,pp.gender);if(pp.hire)bx.set('E'+r,swYYMMDD(pp.hire));if(pp.end)bx.set('F'+r,swYYMMDD(pp.end));if(pp.wage)bx.set('G'+r,+pp.wage);
      const sn=`'${names[Math.floor(i/10)]}'`,pr=7+(i%10)*8,a=`${sn}!AN${pr+2}+${sn}!AN${pr+3}`,newM=pp.hire&&pp.hire>=mS,ret=pp.end&&pp.end<=mE;
      // 근태표 합계 칸을 그 사람 자리에서 바로 가져옴 (틀 수식은 시트마다 찾는 범위가 달라 근태표3 사람이 0이 되던 것)
      const ap=k=>`IF(${sn}!AP${pr+k}=0,"",${sn}!AP${pr+k})`;
      /* v200: I·M~Q는 실제 파일(틀) 수식 그대로 둠 (사용자 12-04 「왜 니맘대로 바꿔」). 틀 수식이 그 사람 근태표 시트를 안 찾는 칸(2공장 근태표2·3 사람, 손으로 친 =24*8 줄)만
         8행 파일 수식을 그 줄로 옮기거나, 그래도 못 찾으면 그 사람 근태표 칸을 바로 가리킴 */
      const shN=names[Math.floor(i/10)],shRe=new RegExp(`(^|[^가-힣\\w'])('${shN.replace(/[()]/g,'\\$&')}'|${shN.replace(/[()]/g,'\\$&')})!`),fOf=ref=>{const c=bx.cell(ref);return[...c.children].find(k=>k.localName==='f')?.textContent||''};
      const keepF=(col,direct)=>{const t=fOf(col+r);if(t&&shRe.test(t))return;if(!/근태표/.test(t)){const t8=fOf(col+'8');if(t8&&shRe.test(t8)){bx.set(col+r,'',t8.replace(/(?<![A-Z$])C8(?!\d)/g,'C'+r));return}}bx.set(col+r,'',direct)};
      keepF('I',`(${sn}!AN${pr}+${sn}!AN${pr+1}+${sn}!AN${pr+4})*8`);keepF('M',ap(6));keepF('N',ap(2));keepF('O',ap(3));keepF('P',ap(4));keepF('Q',ap(5));
      const q=`COUNTIF(${sn}!H${pr}:AL${pr},"~?")`;bx.set('J'+r,'',`IF(${a}+${q}=0,"",${a}+${q})`); // 「?」(빠진 날)도 결근·무급으로 셈 — 엑셀에서 고치면 다시 계산됨
      /* v200: 기숙사비 = 실제 파일대로 (26년 10월 1공장 파일: 결근 없으면 숫자 100000, 결근 있으면 =INT(100000/208*I)). 208 자리는 그 달 만근시간 숫자. 엑셀 받을 때 swBillToFile이 파일처럼 숫자/수식으로 바꿈 */
      if(pp.dorm&&!ret)bx.set('AD'+r,'',newM?`INT(100000/${MH}*I${r})`:`IF(J${r}="",100000,INT(100000/${MH}*I${r}))`);
      const bon=bonus&&pp.kor&&pp.hire&&dgAddM(pp.hire,3)<=mE?`INT(G${r}*209*${bonus*100}%)`:'';
      if(pp.kor){/* v156: 한국인 상여는 입사 3개월 지난 달부터 (바탕화면 파일: 25-11-03 입사 → 26년 2월부터, 사용자 12-02) */if(!ret&&(!pp.hire||dgAddM(pp.hire,3)<=mE))bx.set('AE'+r,'',`G${r}*209/12`)}else if(!newM&&!ret)bx.set('AE'+r,'',`IF(J${r}="",G${r}*8,"")`);
      if(pp.aa)bx.set('AA'+r,pp.aa);if(pp.ac)bx.set('AC'+r,pp.ac);if(pp.h)bx.set('H'+r,pp.h);
      if(bon)bx.set(bC+r,'',bC==='AC'&&pp.ac?`${+pp.ac}+${bon}`:bon)}
    zip.file(path[BN],bx.xml());
    {const MM0=(swPref().setMemo||{})[plant];if(MM0){const L=[...(MM0.hdr||[])];for(let i=0;i<cap;i++){const pp=ppl[i];if(!pp)break;const m=MM0.people[swNorm(pp.name)];if(m)Object.entries(m).forEach(([c,t])=>L.push({ref:c+(8+i),text:t}))}await xlWriteComments(zip,path[BN],L)}}}
  if(path['공휴일']){const hx=new PyXS(await zip.file(path['공휴일']).async('string'));[...hol].sort().forEach((d,i)=>hx.set('A'+(i+2),d));zip.file(path['공휴일'],hx.xml())}
  for(const f of Object.keys(zip.files).filter(f=>/^xl\/drawings\/drawing\d+\.xml$/.test(f))){const t=await zip.file(f).async('string');zip.file(f,t.replace(/(<a:t>)\d{1,2}(<\/a:t>)/g,`$1${MM}$2`))}
  zip.file('xl/styles.xml',new XMLSerializer().serializeToString(SD.d));
  const buf=await zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'}),file=new File([buf],dh?`${DH_TEAM[plant]} ${M}월 근태내역서.xlsx`:`${Y}년 ${MM}월 삼우 ${plant}공장.xlsx`);
  const b=await swLoadBook(file);if(dh){b.plant=plant;b.ym=ym;b.dh=true}b.gen=true;b.genPeople=ppl;b.genOver=ppl.slice(cap);return b}
// 지난달 삼우 파일 청구내역서에서 사람별 나이프(AA)·우수(AC)·직책시급(H)·기숙사(AD 있음)·한국인(AE=시급×209÷12) 가져오기
// ===== v132: 삼우 당진1·2공장 도급직 급여(시온산업) — 근태표 결과 + 지난달 도급직 파일(사람별 시급·나이프·우수)로 「당진N공장 M월 도급직 급여.xlsx」 =====
// 규칙(26년 10월 파일·'설명 내용' 시트·사용자 12-02): 연장=잔업합, 심야=야간합, 주말=특근+특근잔업(특근잔업만큼 시급×0.5 더), 공제=지각조퇴합,
// 총근무일=그 달 다닌 날−무급·결근·연차 쓴 날, 만근(총근무일=그 달 날수)이면 기본급 시급×209·만근상여 62,500·기숙사 12만, 아니면 ×12÷365×근무일.
// 한국인=안분상여(3개월 이상), 설·추석 상여. 3개월 못 채우고 퇴사=피복비 11만 공제. 퇴사자 연차수당=입사일 기준 월차(1개월마다 1일, 최대 11)+1년마다 15·15·16…, 발생한 해 최저시급×8
const DG_MINW={2021:8720,2022:9160,2023:9620,2024:9860,2025:10030,2026:10320};
const DG_SEOL={2026:2,2027:2,2028:1,2029:2,2030:2},DG_CHUSEOK={2026:9,2027:9,2028:10,2029:9,2030:9};
const dgMinW=y=>{const ks=Object.keys(DG_MINW).map(Number).sort((a,b)=>a-b);let v=DG_MINW[ks[0]];ks.forEach(k=>{if(k<=y)v=DG_MINW[k]});return v};
const dgAddM=(ymd,n)=>{const [y,m,d]=ymd.split('-').map(Number),t=new Date(y,m-1+n,1),last=new Date(t.getFullYear(),t.getMonth()+1,0).getDate();return swYmd(new Date(t.getFullYear(),t.getMonth(),Math.min(d,last)))};
// 퇴사자 연차 발생: [{y,n}] (해마다 일수)
function dgLeaveAccrual(hire,retire){const by={};if(!hire||!retire||retire<hire)return by;
  for(let k=1;k<=11;k++){const d=dgAddM(hire,k);if(d>retire||d>=dgAddM(hire,12))break;const y=+d.slice(0,4);by[y]=(by[y]||0)+1}
  for(let n=1;n<=60;n++){const d=dgAddM(hire,12*n);if(d>retire)break;const y=+d.slice(0,4);by[y]=(by[y]||0)+Math.min(25,15+Math.floor((n-1)/2))}
  return by}
// 지난달 도급직 파일 → 사람별 도급 시급·나이프·우수수당 (이 기기에 저장, 다음 달에도 씀)
/* v158: 엑셀 메모(노트) 읽기·쓰기 — 지난달 청구서 사람 줄에 달린 메모를 이번 달 그 사람 줄 같은 칸으로 옮김 (사용자 12-02 「메모도 전 청구서 그대로」) */
const xlUnesc=t=>String(t).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#10;/g,'\n').replace(/&#13;/g,'').replace(/&amp;/g,'&');
const xlEsc=t=>String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
async function xlReadComments(zip,sheetPath){const rp=sheetPath.replace(/([^/]+)$/,'_rels/$1.rels'),rf=zip.file(rp);if(!rf)return[];const rel=await rf.async('string'),out=[];
  for(const m of rel.matchAll(/<Relationship [^>]*>/g)){const tag=m[0];if(!/\/comments"/.test(tag))continue;let t=(tag.match(/Target="([^"]+)"/)||[])[1]||'';
    const base=sheetPath.replace(/[^/]+$/,'');let full=t.startsWith('/')?t.slice(1):base+t;const seg=[];full.split('/').forEach(x=>{if(x==='..')seg.pop();else if(x&&x!=='.')seg.push(x)});full=seg.join('/');
    const cf=zip.file(full);if(!cf)continue;const cx=await cf.async('string');
    for(const c of cx.matchAll(/<comment [^>]*ref="([A-Z]+\d+)"[^>]*>([\s\S]*?)<\/comment>/g)){const text=[...c[2].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(k=>xlUnesc(k[1])).join('');if(text.trim())out.push({ref:c[1],text})}}
  return out}
async function xlWriteComments(zip,sheetPath,list){if(!list.length)return;const files=Object.keys(zip.files);let n=1;while(files.includes(`xl/comments${n}.xml`)||files.includes(`xl/drawings/vmlDrawing${n}.vml`))n++;
  const rp=sheetPath.replace(/([^/]+)$/,'_rels/$1.rels');let rel=zip.file(rp)?await zip.file(rp).async('string'):'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  if(/\/comments"/.test(rel))return; // 틀에 이미 메모가 있으면 건드리지 않음
  let k=1;while(rel.includes(`Id="rIdc${k}"`))k++;const rC=`rIdc${k}`,rV=`rIdv${k}`;
  rel=rel.replace('</Relationships>',`<Relationship Id="${rC}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments${n}.xml"/><Relationship Id="${rV}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/vmlDrawing${n}.vml"/></Relationships>`);zip.file(rp,rel);
  const cm=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>ERP</author></authors><commentList>${list.map(o=>`<comment ref="${o.ref}" authorId="0"><text><r><rPr><sz val="9"/><color indexed="81"/><rFont val="돋움"/><family val="3"/><charset val="129"/></rPr><t xml:space="preserve">${xlEsc(o.text)}</t></r></text></comment>`).join('')}</commentList></comments>`;
  zip.file(`xl/comments${n}.xml`,cm);
  const shp=list.map((o,i)=>{const m=o.ref.match(/^([A-Z]+)(\d+)$/),c=xlIdx(m[1]),r=+m[2]-1;return `<v:shape id="_x0000_s${1025+n*1000+i}" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:2pt;width:140pt;height:60pt;z-index:${i+1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${c+1}, 15, ${r}, 2, ${c+3}, 15, ${r+4}, 16</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${r}</x:Row><x:Column>${c}</x:Column></x:ClientData></v:shape>`}).join('');
  zip.file(`xl/drawings/vmlDrawing${n}.vml`,`<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${n}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shp}</xml>`);
  let sx=await zip.file(sheetPath).async('string');if(!/xmlns:r=/.test(sx.slice(0,2000)))sx=sx.replace(/<worksheet /,'<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ');
  const tag=`<legacyDrawing r:id="${rV}"/>`,mm=sx.match(/<(legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[\s>/]/);sx=mm?sx.slice(0,mm.index)+tag+sx.slice(mm.index):sx.replace('</worksheet>',tag+'</worksheet>');zip.file(sheetPath,sx);
  let ct=await zip.file('[Content_Types].xml').async('string');if(!/Extension="vml"/.test(ct))ct=ct.replace('</Types>','<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/></Types>');
  ct=ct.replace('</Types>',`<Override PartName="/xl/comments${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/></Types>`);zip.file('[Content_Types].xml',ct)}
// 메모 목록 → {사람: {칸: 글}}, 머리 줄 메모는 hdr
function xlMemoSplit(list,firstRow,nameAt){const people={},hdr=[];list.forEach(o=>{const m=o.ref.match(/^([A-Z]+)(\d+)$/),r=+m[2];if(r<firstRow){hdr.push(o);return}const nm=nameAt(r);if(!nm)return;(people[nm]=people[nm]||{})[m[1]]=o.text});return{people,hdr}}
async function dgImport(f,plant){await pyZipLib();const sh=await pyRows(f),s=sh[0];if(!s)throw new Error('시트를 못 읽었습니다.');const rows=s.rows||[];
  let hr=-1,H=[];for(let i=0;i<Math.min(rows.length,10);i++){const r=(rows[i]||[]).map(v=>String(v??'').replace(/\s+/g,''));if(r.includes('성명')&&r.includes('시급')){hr=i;H=r;break}}
  if(hr<0)throw new Error('도급직 급여 파일 모양이 아닙니다. (성명·시급 칸이 있는 첫 시트)');
  const c=k=>H.indexOf(k),cN=c('성명'),cW=c('시급'),cV=c('나이프수당'),cU=c('우수수당'),cD=c('부서'),pl=(/당진\s*1|1\s*공장/.test(s.name+f.name)?'1':/당진\s*2|2\s*공장/.test(s.name+f.name)?'2':plant);
  const p=swPref();p.dg=p.dg||{};const P=p.dg[pl]=p.dg[pl]||{};let n=0;
  /* v161: 파일 이름의 「N월」로 그 파일의 달을 정함 → 사람별 그 달 금액(퇴직금 3개월 평균임금용)을 dgHist에 모음. 시급·부서·메모는 가장 최근 달 파일 것만 씀 */
  const fm=+((f.name.match(/(\d{1,2})\s*월/)||[])[1]||0),cur=swB?.ym||swYmd(new Date()).slice(0,7);let fym='';if(fm>=1&&fm<=12){let y=+cur.slice(0,4);if(`${y}-${String(fm).padStart(2,'0')}`>cur)y--;fym=`${y}-${String(fm).padStart(2,'0')}`}
  p.dgYm=p.dgYm||{};const newest=!fym||!p.dgYm[pl]||fym>=p.dgYm[pl];if(fym&&newest)p.dgYm[pl]=fym;
  p.dgHist=p.dgHist||{};const HI=p.dgHist[pl]=p.dgHist[pl]||{},hc=k=>H.indexOf(k),HK={G:'총근무일',H:'기본급',J:'연장수당',L:'심야수당',N:'주말수당',P:'공제수당',Q:'만근상여',R:'안분상여',V:'나이프수당',W:'우수수당'};
  for(let i=hr+1;i<rows.length;i++){const r=rows[i]||[],nm=String(r[cN]??'').trim();if(/총|합\s*계/.test(nm))break;if(!nm||/^[\d.]+$/.test(nm))continue;const w=swNum(r[cW]);if(!w)continue;
    if(fym){const o={w,src:'file'};Object.entries(HK).forEach(([k,h])=>{const c=hc(h);o[k]=c>=0?Math.round(swNum(r[c])):0});(HI[swNorm(nm)]=HI[swNorm(nm)]||{})[fym]=o}
    if(newest)P[swNorm(nm)]={w,v:cV>=0?swNum(r[cV]):0,u:cU>=0?swNum(r[cU]):0,d:cD>=0?swDeptClean(r[cD]):''};n++}
  let mc=0;try{const zip=await JSZip.loadAsync(await f.arrayBuffer()),{path}=await swPaths(zip),sp=path[s.name];if(sp){const r0=s.r0||0,list=await xlReadComments(zip,sp);
    const nmAt=R=>{const v=String((rows[R-1-r0]||[])[cN]??'').trim();return v&&!/^[\d.]+$/.test(v)&&!/총|합\s*계/.test(v)?swNorm(v):''};const M=xlMemoSplit(list,hr+2+r0,nmAt);if(newest){p.dgMemo=p.dgMemo||{};p.dgMemo[pl]=M;mc=list.length}}}catch(e){console.warn('memo',e)}
  swSavePref(p);return{n,plant:pl,mc,ym:fym,newest}}
// ===== v161: 도급직 퇴직금 정산 시트 — 1년 이상 일하고 이번 달 퇴사한 사람마다 「이름 퇴직금」 + 「표지 (퇴직금)」 (10월 파일 루슬란 시트 모양 그대로) =====
// 평균임금 = 퇴사일 전 3개월(첫 달은 날짜만큼 ÷30×일수, 파일과 같음): 기본급(H)·연장근로수당(연장J+심야L+주말N)·기타수당(만근상여Q+한국인 상여R+나이프V+우수W)·공제(−P). 이번 달은 이 파일 값, 지난달들은 「지난달 도급직 파일」로 가져온 값(dgHist)
async function xlAddSheet(zip,name,xml,after,drawingXml){const files=Object.keys(zip.files);let n=1;while(files.includes(`xl/worksheets/sheet${n}.xml`))n++;const sp=`xl/worksheets/sheet${n}.xml`;
  let wbx=await zip.file('xl/workbook.xml').async('string'),rel=await zip.file('xl/_rels/workbook.xml.rels').async('string'),ct=await zip.file('[Content_Types].xml').async('string');
  let rid=`rIdS${n}`;while(rel.includes(`Id="${rid}"`))rid+='x';const ids=[...wbx.matchAll(/sheetId="(\d+)"/g)].map(m=>+m[1]),sid=Math.max(0,...ids)+1;
  const tag=`<sheet name="${xlEsc(name)}" sheetId="${sid}" r:id="${rid}"/>`,ai=after?wbx.indexOf(`name="${xlEsc(after)}"`):-1;
  if(ai>=0){const e=wbx.indexOf('/>',ai)+2;wbx=wbx.slice(0,e)+tag+wbx.slice(e)}else wbx=wbx.replace('</sheets>',tag+'</sheets>');
  rel=rel.replace('</Relationships>',`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/></Relationships>`);
  ct=ct.replace('</Types>',`<Override PartName="/${sp}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  if(drawingXml){let k=1;while(files.includes(`xl/drawings/drawing${k}.xml`)||zip.file(`xl/drawings/drawing${k}.xml`))k++;zip.file(`xl/drawings/drawing${k}.xml`,drawingXml);
    zip.file(`xl/worksheets/_rels/sheet${n}.xml.rels`,`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdD1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${k}.xml"/></Relationships>`);
    ct=ct.replace('</Types>',`<Override PartName="/xl/drawings/drawing${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`)}
  zip.file(sp,xml);zip.file('xl/workbook.xml',wbx);zip.file('xl/_rels/workbook.xml.rels',rel);zip.file('[Content_Types].xml',ct);return sp}
async function dgRetireSheets(zip,{x,ppl,plant,Y,M,ym,warn,p}){
  {/* 이번 달 금액도 모아 둠 → 다음 달부터 지난달 파일 안 넣어도 퇴직금 계산에 씀 (중간저장에도 들어감) */const g=ref=>{const e=[...x.cell(ref).children].find(k=>k.localName==='v');return e?Math.round(+e.textContent||0):0};
    p.dgHist=p.dgHist||{};const HI=p.dgHist[plant]=p.dgHist[plant]||{};ppl.forEach((o,i)=>{const r=2+i,hn=HI[swNorm(o.name)]=HI[swNorm(o.name)]||{};if(hn[ym]?.src==='file')return;/* v164: 실제 파일에서 넣은 값이 있으면 ERP 계산값으로 덮지 않음 */hn[ym]={w:o.w,G:o.G,H:g('H'+r),J:g('J'+r),L:g('L'+r),N:g('N'+r),P:g('P'+r),Q:g('Q'+r),R:g('R'+r),V:g('V'+r),W:g('W'+r)}});swSavePref(p)}
  const tg=ppl.map((o,i)=>({o,r:2+i})).filter(({o})=>o.retire&&o.hire&&dgAddM(o.hire,12)<=dgAddM(o.retire,0)&&(Date.parse(o.retire)-Date.parse(o.hire))/864e5+1>=365);if(!tg.length)return;
  const [t1,t2,t3]=await Promise.all(['samwoo-retire-sheet.xml','samwoo-retire-cover.xml','samwoo-retire-cover-drawing.xml'].map(f=>fetch('tpl/'+f+'?v=erp161').then(r=>{if(!r.ok)throw new Error('퇴직금 틀 파일을 불러오지 못했습니다.');return r.text()})));
  const gv=ref=>{const e=[...x.cell(ref).children].find(k=>k.localName==='v');return e?Math.round(+e.textContent||0):0};
  const HI=(p.dgHist||{})[plant]||{},now=swYmd(new Date()),names=[],RS={},yy=s=>s.slice(2,4),mmdd=s=>`${s.slice(5,7)}/${s.slice(8,10)}`;
  for(const {o,r} of tg){const nm=swNorm(o.name),emp=employees.find(z=>String(siteOf(z)).startsWith('삼우')&&swNorm(z.name)===nm),sx=new PyXS(t1);
    sx.set('B5',o.name);if(emp?.resident_no)sx.set('B6',String(emp.resident_no));if(emp?.address)sx.set('B7',String(emp.address));
    sx.set('B8',xlSerial(o.hire));sx.set('B9',xlSerial(o.hire));sx.set('B10',xlSerial(o.retire));sx.set('B12','',`${o.w}*8`);sx.set('A39',xlSerial(now));
    // 3개월 구간: 퇴사일 다음날에서 3개월 전 ~ 퇴사일
    const st=dgAddM(swYmd(new Date(Date.parse(o.retire+'T00:00:00')+864e5)),-3),segs=[];let a=st;
    while(a<=o.retire){const y=+a.slice(0,4),m=+a.slice(5,7),last=new Date(y,m,0).getDate(),me=`${a.slice(0,7)}-${String(last).padStart(2,'0')}`,b=me<o.retire?me:o.retire;segs.push({ym:a.slice(0,7),a,b,days:+b.slice(8)-+a.slice(8)+1,full:a.endsWith('-01')&&b===me,last});a=swYmd(new Date(y,m,1))}
    const cols=segs.length===4?['C','D','F','H']:['D','F','H'].slice(3-segs.length),miss=[],noR=[];
    segs.forEach((g,i)=>{const c=cols[i];if(!c)return;sx.set(c+'15',`${yy(g.a)}.${mmdd(g.a)}~${mmdd(g.b)}`);sx.set(c+'16',g.days);
      let v=null;if(g.ym===ym)v={H:gv('H'+r),J:gv('J'+r),L:gv('L'+r),N:gv('N'+r),P:gv('P'+r),Q:gv('Q'+r),R:gv('R'+r),V:gv('V'+r),W:gv('W'+r)};else v=(HI[nm]||{})[g.ym]||null;
      if(!v){miss.push(+g.ym.slice(5)+'월');return}
      if(o.kor&&v.R==null)noR.push(+g.ym.slice(5)+'월');/* v165: v164 전에 저장된 달은 안분상여(R)가 안 들어 있음 → 알려 줌 */
      const part=i===0&&!g.full&&g.a.slice(8)!=='01'/* v163: ÷30×일수는 3개월 맨 앞 중간부터인 달만. 퇴사한 달은 그 달 급여(이미 근무일만큼) 그대로 — 김용신 11월이 또 ÷30×6 되던 것 */,wrap=e=>part?`INT((${e})/30*${g.days})`:e,terms=a2=>a2.filter(n=>n).join('+')||'0';
      const base=v.H||0,ot=terms([v.J,v.L,v.N]),etc=terms([v.Q,v.R,v.V,v.W])/* v164: 한국인 상여(R 안분상여)도 기타수당에 (사용자 12-02 「상여 해줘」) */,ded=v.P?`-${v.P}`:'';
      if(part){sx.set(c+'17','',wrap(base));sx.set(c+'18','',wrap(ot));sx.set(c+'19','',wrap(etc));if(ded)sx.set(c+'20','',wrap(ded))}
      else{sx.set(c+'17',base);sx.set(c+'18','',ot);sx.set(c+'19','',etc);if(ded)sx.set(c+'20',-v.P)}});
    if(noR.length)warn.unshift(`⚠ ${o.name} 퇴직금: ${noR.join('·')}은 예전에 저장된 자료라 안분상여(R)가 없어 기타수당이 0입니다 — 「지난 도급직 파일 넣기」에 그 달 실제 도급직 파일을 넣고 다시 받아 주세요.`);
    if(miss.length)warn.unshift(`⚠ ${o.name} 퇴직금: ${miss.join('·')} 금액이 없어 비워 뒀습니다 — 「지난달 도급직 파일」에 그 달 도급직 파일을 넣고 다시 받으면 채워집니다.`);
    const sn=`${o.name} 퇴직금`;RS[sn]=sx;names.push(sn)}
  const cx=new PyXS(t2);cx.set('H8','',names.map(n=>`'${n.replace(/'/g,"''")}'!L34`).join('+'));const d=new Date();cx.set('I13',`${d.getFullYear()} 년   ${String(d.getMonth()+1).padStart(2,'0')}월  ${String(d.getDate()).padStart(2,'0')}일`);
  /* v165: 퇴직금·표지 시트도 값을 미리 계산해 넣음 — 수식만 있고 값이 없어 연장수당·합계·퇴직금이 빈칸으로 보였음 (사용자 12-02) */
  {const cr=pyXlCalc({...RS,'표지 (퇴직금)':cx},[]);if(cr.err)console.warn('퇴직금 수식 계산 못 한 칸',cr.err,cr.errs)}
  let prev='청구내역서';for(const sn of names){await xlAddSheet(zip,sn,RS[sn].xml(),prev);prev=sn}
  await xlAddSheet(zip,'표지 (퇴직금)',cx.xml(),names[names.length-1],t3.replace(/(<a:t>)\d{1,2}\s*(<\/a:t>)/,`$1${M}$2`));
  warn.push(`퇴직금 시트 만듦: ${tg.map(t=>t.o.name).join(', ')} (1년 이상 일하고 이번 달 퇴사)`)}
/* v161: 보관된 도급직 자료(달별)를 눈에 보이게 — 최근 12달 ✓/없음, 이번 달 1년 이상 퇴사자의 퇴직금에 필요한 달 */
function dgHistHtml(plant,ym){if(!ym)return'';const p=swPref(),HI=(p.dgHist||{})[plant]||{},cnt={};Object.values(HI).forEach(m=>Object.keys(m||{}).forEach(k=>{cnt[k]=(cnt[k]||0)+1}));
  const months=[];for(let k=12;k>=0;k--)months.push(dgAddM(ym+'-01',-k).slice(0,7));
  const chip=m=>`<span class="dg-hm ${cnt[m]?'on':'off'}" title="${cnt[m]?`${cnt[m]}명 금액 보관`:'보관된 자료 없음'}">${m.slice(2,4)}.${+m.slice(5)}월 ${cnt[m]?'✓ '+cnt[m]+'명':'없음'}</span>`;
  const mE=`${ym}-${String(new Date(+ym.slice(0,4),+ym.slice(5),0).getDate()).padStart(2,'0')}`,need=[];
  (swB?.genPeople||[]).forEach(o=>{if(!o.end||!o.hire||o.end>mE||o.end<ym+'-01')return;if((Date.parse(o.end)-Date.parse(o.hire))/864e5+1<365)return;
    const st=dgAddM(swYmd(new Date(Date.parse(o.end+'T00:00:00')+864e5)),-3).slice(0,7),ms=[];let m=st;while(m<ym){ms.push(m);m=dgAddM(m+'-01',1).slice(0,7)}
    const miss=ms.filter(x=>!(HI[swNorm(o.name)]||{})[x]);need.push(`<b>${esc(o.name)}</b> 퇴직금에 필요한 달 ${ms.map(x=>+x.slice(5)+'월').join('·')} → ${miss.length?`<span class="dg-miss">${miss.map(x=>+x.slice(5)+'월').join('·')} 없음</span>`:'<span class="dg-ok">다 있음</span>'}`)});
  return `<div class="dg-hist"><div><b>보관된 도급직 자료</b> <small>(「지난 도급직 파일 넣기」로 넣은 파일 + 매달 도급직 급여 받을 때 저장, 중간저장에도 들어감)</small></div><div class="dg-hms">${months.map(chip).join('')}</div>${need.length?`<div class="dg-need">${need.join('<br>')}</div>`:''}</div>`}
async function dgExcel(){if(!swB||!swRes||swB.dh)return;await pyZipLib();const plant=swB.plant||swPlantNow(),R=swRes,Y=R.Y,M=R.M,last=R.last,MM=String(M).padStart(2,'0'),ym=swB.ym,mS=ym+'-01',mE=`${ym}-${String(last).padStart(2,'0')}`;
  const res=await fetch('tpl/samwoo-dogeup.xlsx?v=erp132b');if(!res.ok)throw new Error('도급직 틀 파일을 불러오지 못했습니다.');
  const zip=await JSZip.loadAsync(await res.arrayBuffer()),{path}=await swPaths(zip),SN0='시온산업 - 당진2',SN=`시온산업 - 당진${plant}`;
  const x=new PyXS(await zip.file(path[SN0]).async('string')),q=new PyXS(await zip.file(path['청구내역서']).async('string'));
  const p=swPref(),DG=(p.dg||{})[plant]||{},SET=(p.set||{})[plant]||{},gp=new Map((swB.genPeople||[]).map(o=>[swNorm(o.name),o])),warn=[],wf=[],dd=[];
  const ppl=R.emps.filter(t=>t.e.name&&!(t.e.retire&&t.e.retire<mS)&&!(t.e.hire&&t.e.hire>mE)).map(t=>{const e=t.e,nm=swNorm(e.name),f=t.f,emp=employees.find(z=>siteOf(z)===`삼우${plant}공장`&&swNorm(z.name)===nm);
      const a=e.hire&&e.hire>mS?e.hire:mS,b=e.retire&&e.retire<mE?e.retire:mE,span=Math.round((new Date(b)-new Date(a))/864e5)+1;let off=0,qn=0,lv=0;
      const sum=i=>{let v=0;for(let d=1;d<=last;d++){const n=+f[i][d];if(isFinite(n))v+=n}return v},spo=sum(3);
      const offD=new Set(),restD=new Set();
      for(let d=1;d<=last;d++){const ymd=`${ym}-${String(d).padStart(2,'0')}`;if(ymd<a||ymd>b)continue;const c=String(f[0][d]??''),rest=R.hol.has(ymd)||new Date(ymd+'T00:00:00').getDay()%6===0;if(c==='무급'||c==='결근'){off++;offD.add(d)}else if(c==='?'){off++;qn++;offD.add(d)}else if(c==='유급'&&!rest){off++;lv++;offD.add(d)}else if(new Date(ymd+'T00:00:00').getDay()%6===0&&!['주','야','특'].includes(c)&&!(+f[2][d]>0)&&!(+f[1][d]>0))restD.add(d)}/* v156: 사이에 낀 날로 빼는 건 토·일만. 공휴일·명절(유급)은 빼지도 잇지도 않음 (사용자 12-02 「쭉 쉴 때만, 명절은 안 빼기」, 추연준 25년 1월 28일) */
      {/* v155: 쉬는 날(토·일·공휴일, 일 안 함)이 앞뒤로 빠진 날 사이에 끼면 근무일에서 뺌 — 김쌤 11월: 16~30일 빠짐 → 토·일 4일도 빼서 15일 (사용자 12-02 「토요일 일요일 넣으면 안돼」) */
        const dA=+a.slice(8),dB=+b.slice(8),side=(d,st)=>{for(let k=d+st;k>=dA&&k<=dB;k+=st){if(restD.has(k))continue;return offD.has(k)}return null};
        restD.forEach(d=>{const L=side(d,-1),Rr=side(d,1);if(L===true&&Rr===true)off++})/* v166: 앞뒤가 둘 다 실제로 빠진 날일 때만 뺌. 달 첫날·끝(바깥)은 빠진 날로 안 봄 — 11/1(일) 뒤 11/2 빠짐만으로 11/1까지 빠지던 것(예츠 슬라와 27→28, 아워즈 26→27, 사용자 12-02) */}
      const st=SET[nm]||{},g=gp.get(nm),kor=st.kor??g?.kor??(emp?!String(emp.visa||'').trim():false),dg=DG[nm];
      let w=dg?.w||0;if(!w){w=+st.g||g?.wage||swNum(emp?.hourly_wage)||10320;wf.push(`${e.name}(${w}원${kor?', 한국인 도급 시급 확인':''})`)}
      if(qn)warn.push(`${e.name}: 「?」 ${qn}일은 일 안 한 날로 뺌`);
      const pd=swDeptPrev(plant,nm,true),ed=String(emp?.department||'').trim();if(swDeptDiff(pd,ed))dd.push(`${e.name}(지난달 청구 ${pd} / ERP ${ed})`);
      return{name:e.name,dept:pd||e.dept||ed,hire:e.hire||'',retire:e.retire&&e.retire<=mE?e.retire:'',w,G:Math.max(0,span-off),lv,kor,dorm:st.dorm??g?.dorm??true,
        ot:sum(1),nt:sum(4),wk:sum(2)+spo,spo,late:sum(5),knife:dg?.v||+st.aa||0,best:dg?.u||0,nofb:!!st.nofb}}).sort((a,b)=>(a.hire||'9999').localeCompare(b.hire||'9999')||a.name.localeCompare(b.name,'ko'));
  if(ppl.length>31)throw new Error(`사람이 ${ppl.length}명이라 도급직 틀(31명)보다 많습니다.`);
  const dot=s=>s?s.slice(0,10).replace(/-/g,'.'):'',v=n=>n?+(+n).toFixed(2):'';
  /* v154: 최종본처럼 빨간 글씨 — 근무일 적은 사람(G·H·Q·R·AK), 주말수당 추가분 있는 사람(N), 공제시간 있는 사람(O·P) (사용자 12-02) */
  const SD=swStyles(await zip.file('xl/styles.xml').async('string')),redM=new Map(),fontsE=SD.q('fonts'),xfsE=SD.q('cellXfs');
  const red=ref=>{const c=x.cell(ref),s0=c.getAttribute('s')||'0';if(!redM.has(s0)){const xf=SD.xfs[+s0];let id=s0;if(xf){const f0=fontsE.children[+(xf.getAttribute('fontId')||0)],nf=f0?f0.cloneNode(true):SD.d.createElementNS(SD.ns,'font');[...nf.children].filter(k=>k.localName==='color').forEach(k=>nf.removeChild(k));const ce=SD.d.createElementNS(SD.ns,'color');ce.setAttribute('rgb','FFFF0000');const sz=[...nf.children].find(k=>k.localName==='sz');sz&&sz.nextSibling?nf.insertBefore(ce,sz.nextSibling):nf.insertBefore(ce,[...nf.children].find(k=>/^(name|family|charset|scheme)$/.test(k.localName))||null);fontsE.appendChild(nf);fontsE.setAttribute('count',fontsE.children.length);const n=xf.cloneNode(true);n.setAttribute('fontId',fontsE.children.length-1);n.setAttribute('applyFont','1');xfsE.appendChild(n);xfsE.setAttribute('count',xfsE.children.length);SD.xfs.push(n);id=String(xfsE.children.length-1)}redM.set(s0,id)}c.setAttribute('s',redM.get(s0))};
  ppl.forEach((o,i)=>{const r=2+i,full=o.G===last,ge3=o.hire&&dgAddM(o.hire,3)<=mE;
    x.set('A'+r,i+1);x.set('B'+r,o.name);x.set('C'+r,o.dept||'');x.set('D'+r,dot(o.hire));x.set('E'+r,dot(o.retire));x.set('F'+r,o.w);x.set('G'+r,o.G);
    x.set('H'+r,'',full?`INT(F${r}*209)`:`INT(F${r}*209*12/365*G${r})`);
    x.set('I'+r,v(o.ot));x.set('J'+r,'',`INT(F${r}*I${r}*1.5)`);x.set('K'+r,v(o.nt));x.set('L'+r,'',`INT(K${r}*F${r}*0.5)`);
    x.set('M'+r,v(o.wk));x.set('N'+r,'',`INT(M${r}*F${r}*1.5${o.spo?`+F${r}*${v(o.spo)}*0.5`:''})`);x.set('O'+r,v(o.late));x.set('P'+r,'',`INT(O${r}*F${r})`);
    if(!o.kor)x.set('Q'+r,'',full?'$AR$2':`INT($AR$2*12/365*G${r})`);
    else if(ge3){x.set('R'+r,'',full?`INT(F${r}*209/12)`:`INT(F${r}*209/365*G${r})`);if(DG_SEOL[Y]===M)x.set('S'+r,'',`INT(F${r}*209*45%)`);if(DG_CHUSEOK[Y]===M)x.set('U'+r,'',`INT(F${r}*209*35%)`)}
    if(o.knife)x.set('V'+r,o.knife);if(o.best)x.set('W'+r,o.best);
    if(o.retire){const by=dgLeaveAccrual(o.hire,o.retire),ks=Object.keys(by).map(Number).sort();if(ks.length)x.set('X'+r,'',ks.map(y=>y===Y?`F${r}*8*${by[y]}`:`${dgMinW(y)}*8*${by[y]}`).join('+'))/* v158: 퇴사자 연차수당 = 올해 생긴 건 본인 시급×8×일수, 지난해 생긴 건 그해 시급(최저시급)으로 따로 한 줄 — 10월 실제 파일 루슬란 =10030*8*3+10320*8*23 (사용자 12-02 「25년도 시급… 한개 해야되는거아냐」) */}
    x.set('Z'+r,'',`H${r}+J${r}+L${r}+N${r}-P${r}+Q${r}+R${r}+S${r}+T${r}+U${r}+V${r}+W${r}+X${r}+Y${r}`);
    [['AA',`INT(Z${r}*$AO$2)`],['AB',`INT(AA${r}*$AO$3)`],['AC',`INT(Z${r}*$AO$4)`],['AD',`INT(Z${r}*$AO$5)`],['AE',`INT(Z${r}*$AO$6)`],['AF',`SUM(AA${r}:AE${r})`],['AG',`INT(Z${r}*$AO$7)`],['AH',`INT(Z${r}*$AO$8)`],['AI',`SUM(AG${r}:AH${r})`],['AJ',`AF${r}+AI${r}`]].forEach(([c,fm])=>x.set(c+r,'',fm));
    if(o.dorm)x.set('AK'+r,'',full?'INT(120000)':`INT(120000*12/365*G${r})`);
    if(o.retire&&o.hire&&o.retire<dgAddM(o.hire,3)&&!o.nofb)x.set('AL'+r,110000);/* v156: 사람별 수당 「피복비 안 뗌」(짧게 일하기로 약속한 사람) */
    x.set('AM'+r,'',`Z${r}+AJ${r}+AK${r}-AL${r}`);
    if(!full){['G','H'].forEach(c=>red(c+r));if(!o.kor)red('Q'+r);else if(ge3)red('R'+r);if(o.dorm)red('AK'+r)}
    if(o.spo)red('N'+r);if(o.late){red('O'+r);red('P'+r)}});
  for(let r=2+ppl.length;r<=32;r++)x.hide(r);
  {/* v158: 부서별 합계(36~39줄)는 틀에 출하·나사·도금·슬리터로 고정돼 있어, 그 밖의 부서(1공장 3.2T·트리밍, 새로 온 사람 부서 등)는 빠져서 D40 합계가 청구금액과 달랐음 → 이번 달 실제 부서로 채우고, 합계 줄은 전체 사람으로 */
    /* v161: 부서별 표는 앞 낱말로 묶음 — 「출하 흑관」은 출하 줄에 (COUNTIF "출하*") */
    const dc=new Map();ppl.forEach(o=>{const d=String(o.dept||'').trim().split(/\s+/)[0]||'(부서 없음)';dc.set(d,(dc.get(d)||0)+1)});const ds=[...dc.keys()].sort((a,b)=>dc.get(b)-dc.get(a));
    for(let k=0;k<4;k++){const r=36+k,d=ds[k];if(d){const q2=d==='(부서 없음)'?'':d.replace(/"/g,'""')+'*';x.set('B'+r,d);x.set('C'+r,'',`COUNTIF($C$2:$C$32,"${q2}")`);x.set('D'+r,'',`SUMIF($C$2:$C$32,"${q2}",$AM$2:$AM$32)`)}else{x.set('B'+r,'');x.set('C'+r,'');x.set('D'+r,'')}}
    x.set('C40','',`COUNTA($B$2:$B$32)`);x.set('D40','',`SUM($AM$2:$AM$32)`);if(ds.length>4)warn.push(`부서가 ${ds.length}개라 부서별 합계 칸(4줄)에 ${ds.slice(4).join(', ')}은(는) 못 넣었습니다. 합계 줄은 전체 사람으로 맞춰 뒀습니다.`)}
  /* v155: 입사 인원·퇴사 인원 (틀에 남아 있던 1·8 대신 이번 달 숫자) */x.set('D34',ppl.filter(o=>o.hire&&o.hire>=mS&&o.hire<=mE).length);x.set('E34',ppl.filter(o=>o.retire).length);
  if(DG_SEOL[Y]!==M&&DG_CHUSEOK[Y]!==M&&(M===7||M===8)&&ppl.some(o=>o.kor))warn.push('여름휴가 상여(한국인 시급×209×20%)는 받는 달을 몰라 비워 뒀습니다. 이번 달이면 T칸에 직접 넣어 주세요.');
  const now=new Date();q.set('I17',`${now.getFullYear()} 년   ${String(now.getMonth()+1).padStart(2,'0')}월  ${String(now.getDate()).padStart(2,'0')}일`);
  const WS={[SN]:x,'청구내역서':q};
  if(plant!=='2'){q.rows.forEach(rw=>{for(const c of rw.children){const fe=[...c.children].find(k=>k.localName==='f');if(fe)fe.textContent=fe.textContent.split(`'${SN0}'`).join(`'${SN}'`)}})}
  const cr=pyXlCalc(WS,[]);if(cr.err)console.warn('도급직 수식 계산 못 한 칸',cr.err,cr.errs);
  {/* v154: 청구금액 합계(AM34) = 사람별 청구금액 더한 값 = 청구내역서 소계(H13), 합계(H15)=소계+부가세 확인 — 다르면 알려 줌 */const gv=(X,ref)=>{const e=[...X.cell(ref).children].find(k=>k.localName==='v');return e?+e.textContent||0:0};
    let rs=0;for(let r=2;r<2+ppl.length;r++)rs+=gv(x,'AM'+r);const am=gv(x,'AM34'),h13=gv(q,'H13'),h15=gv(q,'H15'),f=n=>Math.round(n).toLocaleString('ko-KR');
    if(Math.abs(rs-am)>0.5||Math.abs(am-h13)>0.5||Math.abs(h13+Math.floor(h13*0.1)-h15)>0.5)warn.unshift(`⚠ 청구금액이 서로 다릅니다: 사람별 더한 값 ${f(rs)}원 · 아래 합계 ${f(am)}원 · 청구내역서 소계 ${f(h13)}원(합계 ${f(h15)}원). 엑셀에서 꼭 확인해 주세요.`);
    else warn.push(`청구금액 확인: 사람별 더한 값 = 아래 합계 = 청구내역서 소계 ${f(am)}원 (부가세 넣은 합계 ${f(h15)}원)`)}
  zip.file(path[SN0],x.xml());zip.file(path['청구내역서'],q.xml());{const MM0=(p.dgMemo||{})[plant];if(MM0){const L=[...(MM0.hdr||[])];ppl.forEach((o,i)=>{const m=MM0.people[swNorm(o.name)];if(m)Object.entries(m).forEach(([c,t])=>L.push({ref:c+(2+i),text:t}))});await xlWriteComments(zip,path[SN0],L)}}zip.file('xl/styles.xml',new XMLSerializer().serializeToString(SD.d));
  await dgRetireSheets(zip,{x,ppl,plant,Y,M,ym,warn,p});
  let wbx=await zip.file('xl/workbook.xml').async('string');wbx=wbx.split(`name="${SN0}"`).join(`name="${SN}"`);wbx=/<calcPr\b/.test(wbx)?wbx.replace(/<calcPr\b([^>]*?)\s*(\/?)>/,(m,a2,sl)=>`<calcPr${a2.replace(/\sfullCalcOnLoad="[^"]*"/,'')} fullCalcOnLoad="1"${sl?'/':''}>`):wbx.replace('</workbook>','<calcPr fullCalcOnLoad="1"/></workbook>');zip.file('xl/workbook.xml',wbx);
  for(const fn of Object.keys(zip.files).filter(n=>/^xl\/drawings\/drawing\d+\.xml$/.test(n))){const t=await zip.file(fn).async('string');zip.file(fn,t.replace(/(<a:t>)\d{1,2}\s*(<\/a:t>)/,`$1${M}$2`))}
  const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',compression:'DEFLATE'});
  const A=document.createElement('a');A.href=URL.createObjectURL(blob);A.download=`당진${plant}공장 ${M}월 도급직 급여.xlsx`;document.body.appendChild(A);A.click();setTimeout(()=>{URL.revokeObjectURL(A.href);A.remove()},1500);
  if(wf.length)warn.unshift(`지난달 도급직 파일에 없어 근태 시급을 쓴 사람: ${wf.join(', ')}`);if(dd.length)warn.unshift(`부서가 다름(지난달 청구 부서로 넣음, ERP는 안 바꿈): ${dd.join(', ')}`);return{n:ppl.length,warn,ppl}}
// ===== v137: 삼우 근태 PDF(복합기 스캔 「기간별 개인 근태 현황」, 한 장=한 사람) 글자 읽기 → 근태표와 비교 =====
const SWP_PDF='https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';let swpBusy=false,swpProg='';
async function swpLibs(){const O=window.IDR_LIB_OVERRIDE||{};if(!window.pdfjsLib)await idrLoadScript(O.pdf||SWP_PDF);pdfjsLib.GlobalWorkerOptions.workerSrc=O.pdfWorker||SWP_PDF.replace('pdf.min.js','pdf.worker.min.js');if(!window.Tesseract)await idrLoadScript(IDR_LIB.tess)}
function swpGroup(a){const o=[];let s=null,p=null;for(const v of a){if(p!=null&&v-p<=3){p=v;continue}if(s!=null)o.push((s+p)/2|0);s=p=v}if(s!=null)o.push((s+p)/2|0);return o}
// 표 선: 세로선 = 열 전체에서 검은 점이 가장 많은 열의 60% 넘는 곳, 가로선 = 표 폭의 절반 넘게 검은 줄 (v147: 위아래 1줄까지 같이 봄 — 흐리거나 살짝 기운 가로선, 2공장 23쪽)
function swpLines(im){const{w,h,d}=im,cc=new Int32Array(w),rc=new Int32Array(h);for(let y=0;y<h;y++){const o=y*w;for(let x=0;x<w;x++)if(d[o+x]<140)cc[x]++}
  let mx=0;for(let x=0;x<w;x++)if(cc[x]>mx)mx=cc[x];const vs=[];for(let x=0;x<w;x++)if(cc[x]>mx*0.6)vs.push(x);const V=swpGroup(vs);if(V.length<2)return{V,H:[]};const L=V[0],R=V[V.length-1];
  for(let y=1;y<h-1;y++){let c=0;const o=y*w;for(let x=L;x<=R;x++)if(d[o+x]<200||d[o-w+x]<200||d[o+w+x]<200)c++;rc[y]=c}const hs=[];for(let y=0;y<h;y++)if(rc[y]>(R-L)*0.5)hs.push(y);return{V,H:swpGroup(hs)}}
const swpN=s=>{s=String(s||'').replace(/[^\d.]/g,'');if(!s)return 0;let v=parseFloat(s);if(!/\./.test(s)&&v>=100)v/=100;return isFinite(v)?v:0};
const swpT=s=>{const m=String(s||'').replace(/[^\d:]/g,'').match(/(\d{1,2}):?(\d{2})$/);return m&&+m[1]<30&&+m[2]<60?`${m[1].padStart(2,'0')}:${m[2]}`:''};
const SWP_F=[['work',7,'근로'],['ot',8,'연장'],['night',9,'야간'],['hol',10,'휴일'],['late',13,'지각'],['early',14,'조퇴'],['go',15,'외출'],['oth',17,'잔업시간']];
// v143: 세로선은 표 양 끝 사이의 정해진 비율 자리로 맞춤 — 선 하나가 흐려 안 잡히고 다른 선이 더 잡히면 칸이 한 칸씩 밀려 야간 값을 연장으로 읽던 문제(백스트샤드)
const SWP_COLR=[0,.0727,.1618,.2565,.2908,.4019,.4479,.4937,.5394,.5852,.6312,.677,.7228,.7686,.8143,.8601,.906,.9516,1];
function swpCols(D,w){if(D.length<2)return null;let best=null;for(let i=0;i<D.length;i++)for(let j=D.length-1;j>i;j--){const L=D[i],R=D[j],W=R-L;if(W<w*0.5)continue;const tol=Math.max(6,W*0.006);let hit=0;const V=SWP_COLR.map(r=>{const e=L+r*W,n=D.find(v=>Math.abs(v-e)<=tol);if(n!=null)hit++;return n??Math.round(e)});if(!best||hit>best.hit)best={hit,V}}return best&&best.hit>=12?best.V:null}
async function swpPage(im,num,kor){const Lr=swpLines(im),HL=Lr.H,V=swpCols(Lr.V,im.w);if(!V||HL.length<4)return{bad:'이 쪽은 표 모양을 못 찾았습니다. 스캔이 비뚤어졌거나 다른 서류일 수 있어요.'};
  const df=[];for(let i=1;i<HL.length;i++){const x=HL[i]-HL[i-1];if(x>20&&x<60)df.push(x)}df.sort((a,b)=>a-b);const pitch=df[df.length>>1]||37,f=HL[0],l=HL[HL.length-1],n=Math.round((l-f)/pitch);if(n<3)return{bad:'이 쪽은 표의 줄을 못 찾았습니다. 스캔이 흐리거나 비뚤어졌을 수 있어요.'};
  const H=[];for(let k=0;k<=n;k++){const e=f+k*(l-f)/n,near=HL.find(v=>Math.abs(v-e)<8);H.push(near??Math.round(e))}
  const cell=async(r,c,wk,sc=2)=>{const x0=V[c]+4,x1=V[c+1]-3,y0=H[r]+4,y1=H[r+1]-3,W=x1-x0,Hh=y1-y0;if(W<4||Hh<4)return'';let ink=0;for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)if(im.d[y*im.w+x]<130)ink++;if(ink<12)return'';
    const cv=document.createElement('canvas');cv.width=W+16;cv.height=Hh+16;const cx=cv.getContext('2d');const id=cx.createImageData(cv.width,cv.height);id.data.fill(255);
    for(let y=0;y<Hh;y++)for(let x=0;x<W;x++){const v=im.d[(y0+y)*im.w+x0+x],o=((y+8)*cv.width+x+8)*4;id.data[o]=id.data[o+1]=id.data[o+2]=v}cx.putImageData(id,0,0);const c2=document.createElement('canvas');c2.width=cv.width*sc;c2.height=cv.height*sc;const x2=c2.getContext('2d');x2.imageSmoothingEnabled=true;x2.imageSmoothingQuality='high';x2.drawImage(cv,0,0,c2.width,c2.height);const{data}=await wk.recognize(c2);return String(data.text||'').trim()};
  const rawName=await cell(1,1,kor),id=(await cell(1,0,num)).replace(/\D/g,'');const name=rawName.replace(/[\(（\[{『].*$/,'').replace(/[^가-힣0-9]/g,'');
  // v142: 맨 아래 합계 줄 = 글자가 있는 마지막 줄 (표 밑에 선이 더 잡혀 빈 줄을 합계로 읽던 문제, 예츠슬라와 4쪽)
  const inkRow=r=>{let k=0;for(let c=5;c<=17;c++){const x0=V[c]+4,x1=V[c+1]-3,y0=H[r]+4,y1=H[r+1]-3;for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)if(im.d[y*im.w+x]<130)k++}return k};let last=n-1;while(last>2&&inkRow(last)<12)last--;
  const rows=[];for(let r=1;r<last;r++){const dt=await cell(r,2,num),m=dt.replace(/\D/g,'').match(/(\d{2})$/);const o={r,dr:m?+m[1]:0,kind:(await cell(r,4,kor)).replace(/[^가-힣]/g,''),in:swpT(await cell(r,5,num)),out:swpT(await cell(r,6,num))};
    for(const[k,c]of SWP_F)o[k]=swpN(await cell(r,c,num));rows.push(o)}
  // 날짜: 줄 번호와 읽은 날짜로 첫 날을 정함(많이 나온 값)
  // v149: 날짜 = 줄마다 읽은 날짜(앞뒤 2줄과 같이 봐서 많이 나온 값) — 중간에 날짜가 건너뛰는 사람(얀슬라와 11/08→11/23, 다른 공장에 있던 기간)
  const vote={};rows.forEach((o,i)=>{if(o.dr>=1&&o.dr<=31){const k=o.dr-i;vote[k]=(vote[k]||0)+1}});const d0=+Object.entries(vote).sort((a,b)=>b[1]-a[1])[0]?.[0]||1;const K=rows.map((o,i)=>o.dr>=1&&o.dr<=31?o.dr-i:null);let pd=0;
  rows.forEach((o,i)=>{const c={};for(let j=Math.max(0,i-2);j<=Math.min(rows.length-1,i+2);j++)if(K[j]!=null)c[K[j]]=(c[K[j]]||0)+(j===i?1.5:1);const b=Object.entries(c).sort((a,b)=>b[1]-a[1])[0];let d=(b?+b[0]:d0)+i;if(d<=pd||d>31)d=pd+1;pd=d;o.d=d;o.i=o.r;delete o.r;delete o.dr});
  const tot={};for(const[k,c]of SWP_F)tot[k]=swpN(await cell(last,c,num));const sum=k=>+rows.reduce((a,o)=>a+o[k],0).toFixed(2);
  // v147: 날짜 합≠합계인 칸은 말이 안 되는 값(24시간 넘음·0.5 단위 아님)을 크기 바꿔 다시 읽음 (미카일2 휴일 7.50→50)
  const odd=v=>v>24||Math.abs(v*2-Math.round(v*2))>0.01;for(const[k,c]of SWP_F){if(Math.abs(sum(k)-tot[k])<=0.01)continue;for(const o of rows){if(!odd(o[k]))continue;for(const sc of[3,1,4]){const v=swpN(await cell(o.i,c,num,sc));if(v>0&&!odd(v)){o[k]=v;break}}}if(Math.abs(sum(k)-tot[k])>0.01&&odd(tot[k]))for(const sc of[3,1,4]){const v=swpN(await cell(last,c,num,sc));if(!(v>31*24)&&Math.abs(sum(k)-v)<=0.01){tot[k]=v;break}}}
  const totMiss=SWP_F.every(([k])=>!tot[k])&&SWP_F.some(([k])=>sum(k)>0),badK=totMiss?[]:SWP_F.filter(([k])=>Math.abs(sum(k)-tot[k])>0.01).map(([k])=>k);
  const chk=totMiss?['PDF 맨 아래 합계 줄을 못 읽었습니다. 날짜별 숫자는 읽었으니 아래 비교는 그대로 보시면 됩니다.']:SWP_F.filter(([k])=>badK.includes(k)).map(([k,,lb])=>`${lb}: 날짜별로 더하면 ${sum(k)}시간인데 맨 아래 합계는 ${tot[k]}시간 → 숫자 하나를 잘못 읽었을 수 있어요. PDF를 보고 확인해 주세요.`);
  rows.forEach(o=>delete o.i);return{id,name,raw:rawName,rows,tot,chk,totMiss,badK}}
async function swpRead(file,onProg){await swpLibs();const doc=await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;
  const num=await Tesseract.createWorker('eng',1,IDR_LIB.tessOpt);await num.setParameters({tessedit_char_whitelist:'0123456789.:',tessedit_pageseg_mode:'7'});
  const kor=await Tesseract.createWorker('kor',1,IDR_LIB.tessOpt);await kor.setParameters({tessedit_pageseg_mode:'7'});const out=[];
  try{for(let pi=1;pi<=doc.numPages;pi++){onProg?.(pi,doc.numPages);const pg=await doc.getPage(pi),v1=pg.getViewport({scale:1});let rot=v1.width<v1.height?90:0;const vp=pg.getViewport({scale:2340/Math.max(v1.width,v1.height),rotation:(pg.rotate+rot)%360});
    const cv=document.createElement('canvas');cv.width=Math.round(vp.width);cv.height=Math.round(vp.height);const cx=cv.getContext('2d',{willReadFrequently:true});cx.fillStyle='#fff';cx.fillRect(0,0,cv.width,cv.height);await pg.render({canvasContext:cx,viewport:vp}).promise;
    const px=cx.getImageData(0,0,cv.width,cv.height).data,W=cv.width,H=cv.height,g=new Uint8Array(W*H);for(let i=0;i<W*H;i++)g[i]=(px[i*4]*299+px[i*4+1]*587+px[i*4+2]*114)/1000;
    const r=await swpPage({d:g,w:W,h:H},num,kor);out.push({...r,page:pi})}}finally{await num.terminate();await kor.terminate()}return out}
// 이름 맞추기: 괄호 뗀 이름이 같으면 → 끝 숫자 빼고 같으면 → 한 글자 다르면(같은 길이)
function swpMatch(pp,emps){const N=s=>swNorm(String(s).replace(/\(.*$/,'')),nm=N(pp.name),nd=nm.replace(/\d+$/,'');
  const ed=(a,b)=>{if(a.length!==b.length)return 9;let c=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])c++;return c};const L=emps.filter(t=>t.e.name);
  return L.find(t=>N(t.e.name)===nm)||L.find(t=>N(t.e.name).replace(/\d+$/,'')===nd&&!L.some(u=>u!==t&&N(u.e.name).replace(/\d+$/,'')===nd))||L.find(t=>ed(N(t.e.name),nm)<=1)||L.find(t=>ed(N(t.e.name).replace(/\d+$/,''),nd)<=1)||null}
// v144: 쪽마다 사람 짝 — 직접 고른 쪽(이 PDF의 쪽 번호로 저장, 다음 달은 사번·이름으로)을 먼저 정하고, 나머지만 이름으로 자동 (24쪽 아워즈를 못 고르던 문제: 23쪽이 먼저 자동으로 가져감)
function swpAssign(D,emps){const p=swPref(),pairs=(p.pdfPair||{})[swB.plant]||{},PG=D.pair||{},used=new Set(),m=new Map(),L=emps.filter(t=>t.e.name);
  D.people.forEach(pp=>{if(pp.bad)return;const k=PG[pp.page]??pairs[pp.id||pp.name];if(!k||k==='-')return;const t=L.find(t=>t.e.name===k&&!used.has(t));if(t){used.add(t);m.set(pp,t)}});
  D.people.forEach(pp=>{if(pp.bad||m.has(pp)||(PG[pp.page]??pairs[pp.id||pp.name])==='-')return;const t=swpMatch(pp,L.filter(x=>!used.has(x)));if(t){used.add(t);m.set(pp,t)}});return m}
function swpMap(emps){const p=swPref(),D=swB&&(p.pdf||{})[swB.plant+'|'+swB.ym],m=new Map();if(!D)return m;swpAssign(D,emps).forEach((t,pp)=>m.set(t,pp));return m}
const swpKey=(t,d)=>`${swB.plant}|${swB.ym}|${t.s.name}|${t.e.name}|${d}`;
/* v163: 고른 것 찾을 때 시트 이름(근태표·근태표1…)은 안 봄 — 사람이 더해지거나 빠져 시트가 바뀌어도 고른 것이 풀리지 않게 */
const swpAltK=k=>{const a=String(k).split('|');return a.length>=5?[a[0],a[1],swNorm(a[3]),a[4],...a.slice(5)].join('|'):k};
const swpAltC=new WeakMap();function swpGet(o,k){if(!o||typeof k!=='string')return undefined;if(k in o)return o[k];const n=Object.keys(o).length;let c=swpAltC.get(o);if(!c||c.n!==n){const m=new Map();for(const x in o)m.set(swpAltK(x),x);c={n,m};swpAltC.set(o,c)}const x=c.m.get(swpAltK(k));return x!==undefined?o[x]:undefined}
function swpState(o){const w=o.work>0||o.hol>0;return w?(o.hol>0&&!o.work?'특근':'근무'):/무급|결근/.test(o.kind)?'무급':/연차|유급|휴가|반차/.test(o.kind)?'휴가':(o.in&&o.out&&!/:\s*$|^\s*:/.test(o.in+o.out))?'출퇴근만':''}
function swpOurs(t,d,R){const c=String(t.v[0][d]??''),n=i=>+t.v[i][d]||0,hol=R.hol.has(`${swB.ym}-${String(d).padStart(2,'0')}`),w=new Date(R.Y,R.M-1,d).getDay();
  const st=['주','야'].includes(c)?'근무':n(2)>0?'특근':['무급','결근'].includes(c)?'무급':['연차','반차'].includes(c)||(c==='유급'&&!hol&&w!==0&&w!==6)?'휴가':c==='?'?'?':'';
  return{c,st,none:!c.trim()&&!st&&!hol&&w!==0&&w!==6&&!n(1)&&!n(3)&&!n(4),ot:n(1),hol:n(2)+n(3),night:n(4),late:n(5)}}
function swpCompare(R){const p=swPref(),D=(p.pdf||{})[swB.plant+'|'+swB.ym];if(!D)return null;const fix0=p.pdfFix||{},ours0=p.pdfOurs||{},fix=new Proxy(fix0,{get:(o,k)=>swpGet(o,k)}),ours=new Proxy(ours0,{get:(o,k)=>swpGet(o,k)}),A=swpAssign(D,R.emps),used=new Set(A.values()),rows=[],ppl=[];
  D.people.forEach(pp=>{if(pp.bad){ppl.push({pp});return}const t=A.get(pp)||null;const S={pdf:{days:0,ot:0,hol:0,night:0,late:0},our:{days:0,ot:0,hol:0,night:0,late:0}};
    pp.rows.forEach(o=>{if(o.d<1||o.d>R.last)return;const P={st:swpState(o),ot:o.ot,hol:o.hol,night:o.night,late:+(o.late+o.early).toFixed(2)};S.pdf.days+=P.st==='근무'?1:0;['ot','hol','night','late'].forEach(k=>S.pdf[k]+=P[k]);if(!t)return;
      const U=swpOurs(t,o.d,R);S.our.days+=U.st==='근무'?1:0;['ot','hol','night','late'].forEach(k=>S.our[k]+=U[k]);
      const diff=[];const PN=!P.st&&!o.in&&!o.out&&!P.ot&&!P.hol&&!P.night&&!U.hol&&![0,6].includes(new Date(R.Y,R.M-1,o.d).getDay())&&!R.hol.has(`${swB.ym}-${String(o.d).padStart(2,'0')}`);const WE=new Date(R.Y,R.M-1,o.d).getDay()%6===0;if((U.none&&P.st==='무급')||(PN&&U.st==='무급')||(WE&&!P.st!==!U.st&&[P.st,U.st].includes('무급'))){}else if((U.none||PN||P.st==='무급')&&P.st!==U.st&&!['근무','특근'].includes(P.st==='무급'?U.st:U.none?P.st:U.st))diff.push('무급 안 됨 확인 필요');else if(P.st!==U.st)diff.push(P.st==='출퇴근만'?'삼우 근무 인정 안 함':'출근');[['ot','연장'],['hol','휴일'],['night','야간'],['late','지각조퇴 확인 필요']].forEach(([k,lb])=>{if(Math.abs(P[k]-U[k])>0.01)diff.push(lb)});const key=swpKey(t,o.d);
      if(diff.length||fix[key])rows.push({t,pp,o,P,U,d:o.d,diff,key,pick:fix[key]?(fix[key].m?'m':'p'):ours[key]?'o':''})});
    ppl.push({pp,t,S})});
  R.emps.filter(t=>t.e.name&&!used.has(t)).forEach(t=>ppl.push({t,noPdf:true}));rows.sort((a,b)=>a.d-b.d||a.t.e.name.localeCompare(b.t.e.name,'ko'));
  {const RK=swB.plant+'|'+swB.ym,RP=(p.pdfRepick||{})[RK];if(RP&&RP.length){const ra=new Set(RP.map(swpAltK));let n=0;rows.forEach(x=>{if(!ra.has(swpAltK(x.key))||x.pick)return;fix0[x.key]=swpMakeFix(x);delete ours0[x.key];x.pick='p';n++});delete p.pdfRepick[RK];p.pdfFix=fix0;swSavePref(p);if(n)setTimeout(()=>{swRes=swCompute();renderSwView()},0)}}
  return{D,rows,ppl}}
function swpMakeFix(x){const f=swpFixOf(x.o,x.U.c,swpSat(x.d)),bk=x.pp.badK||SWP_F.filter(([k,,lb])=>(x.pp.chk||[]).some(m=>m.startsWith(lb))).map(([k])=>k),T=x.t.v,d=x.d;if(bk.includes('ot'))f.ot=T[1][d]??'';if(bk.includes('hol')){f.sp=T[2][d]??'';f.spo=T[3][d]??''}if(bk.includes('night'))f.night=T[4][d]??'';if(bk.includes('late')||bk.includes('early'))f.late=T[5][d]??'';return f}
// 「삼우대로」 고른 날 → 근태표 값 (출근 줄·잔업·특근·특근잔업·야간·지각조퇴)
const swpSat=d=>{const ym=swB?.ym||'',dt=new Date(+ym.slice(0,4),+ym.slice(5)-1,d);return dt.getDay()===6&&!(swRes?.hol&&swRes.hol.has(`${ym}-${String(d).padStart(2,'0')}`))};
function swpFixOf(o,cur,sat){/* v155: sat = 공휴일 아닌 토요일 → 휴일 시간 전부 특근 */const st=swpState(o),z=h=>h>0?+h.toFixed(2):'';let c=cur;if(st==='근무')c=['주','야'].includes(cur)?cur:(o.night>0?'야':'주');else if(st==='특근')c=['주','야'].includes(cur)?'':cur;else if(st==='무급')c='무급';else if(st==='휴가')c='유급';else if(['주','야','?'].includes(cur))c='';
  return{c,ot:z(o.ot),sp:z(sat?o.hol:Math.min(o.hol,8)),spo:z(sat?0:Math.max(0,o.hol-8)),night:z(o.night),late:z(o.late+o.early)}}
// v151: 가치업에 없어 근태표에 없는 PDF 사람(제우스 등) → 사용자가 누르면 근태표(기본 틀)에 넣고, 그 사람 날짜를 모두 「삼우대로」 고른 것으로 (자동 아님, 누른 사람만)
async function swpAddPerson(page){const p0=swPref(),pl=swB.plant,ym=swB.ym,D=(p0.pdf||{})[pl+'|'+ym],pp=D?.people.find(x=>x.page===page);if(!pp||!pp.name)return;
  if(!swB.gen||!swG){swMsg('삼우 파일을 올려서 만든 근태표에는 사람을 더할 수 없습니다. ①칸을 비우고 기본 틀로 만들어 주세요.',true);return}
  const p=swPref();p.pdfAdd=p.pdfAdd||{};const L=p.pdfAdd[pl+'|'+ym]=p.pdfAdd[pl+'|'+ym]||[];if(!L.includes(pp.name))L.push(pp.name);swSavePref(p);
  await swGen(ym);if(!swB||swB.ym!==ym)return;swRes=swCompute();const C=swpCompare(swRes),rows=C?C.rows.filter(r=>r.pp.page===page):[];if(!rows.length){renderSwView();return}
  const q=swPref();q.pdfFix=q.pdfFix||{};q.pdfOurs=q.pdfOurs||{};const bk=pp.badK||[];rows.forEach(x=>{const f=swpFixOf(x.o,x.U.c,swpSat(x.d)),T=x.t.v,d=x.d;if(bk.includes('ot'))f.ot=T[1][d]??'';if(bk.includes('hol')){f.sp=T[2][d]??'';f.spo=T[3][d]??''}if(bk.includes('night'))f.night=T[4][d]??'';if(bk.includes('late')||bk.includes('early'))f.late=T[5][d]??'';q.pdfFix[x.key]=f;delete q.pdfOurs[x.key]});
  swSavePref(q);swMsg(`${pp.name}: 가치업 기록이 없어 근태표에 넣고 삼우 PDF대로 ${rows.length}일 채웠습니다.${bk.length?' (PDF 합계가 안 맞는 칸은 비워 둠)':''}`);renderSwView()}
/* v166: 가치업에 없는 PDF 사람은 자동으로 근태표에 넣고 삼우대로 (사용자 12-02 「가치업에 없는 인원도 있을 수 있어서 삼우꺼 그대로 써줘야해」, 제우스).
   단, 근태표에 PDF와 짝 못 지은 사람이 남아 있으면 이름을 잘못 읽은 것일 수 있어 자동으로 안 넣고 버튼으로 둠 */
let swpAutoBusy=false;async function swpAutoAdd(){if(swpAutoBusy||swpBusy||!swB||!swB.gen||!swG||swIsDh(swB.plant))return;swpAutoBusy=true;
  try{for(let k=0;k<10;k++){const R=swRes||swCompute(),C=swpCompare(R);if(!C)break;const pg=(C.D.pair||{}),pairs=((swPref().pdfPair||{})[swB.plant])||{};
    if(C.ppl.some(x=>x.noPdf))break;const x=C.ppl.find(x=>x.pp&&!x.pp.bad&&!x.t&&x.pp.name&&(pg[x.pp.page]??pairs[x.pp.id||x.pp.name])!=='-');if(!x)break;
    const done=((swPref().pdfAdd||{})[swB.plant+'|'+swB.ym]||[]).includes(x.pp.name);if(done)break;await swpAddPerson(x.pp.page)}}
  catch(e){console.warn('PDF 사람 자동 넣기 못 함',e)}finally{swpAutoBusy=false}}
/* v154: 다른 날 목록 정렬(날짜순·이름순)·이름 거르기, 기기에 기억 */
let swpView=(()=>{try{return JSON.parse(localStorage.getItem('erp_swpdf_view')||'{}')||{}}catch(e){return{}}})();
function swpTab(R){const C=swpCompare(R),W='일월화수목금토',f2=v=>v?(+v).toFixed(v%1?1:0).replace(/\.0$/,''):'',pl=swB.plant;
  const up=`<div class="py-bar"><label class="primary sm sw-imp">${C?'다른 PDF 올리기':'삼우 근태 PDF 올리기'}<input type="file" id="swPdfIn" accept=".pdf,application/pdf" class="hidden"></label>${swpBusy?`<span class="ml-msg">${esc(swpProg||'읽는 중…')}</span>`:''}${C?`<span>${esc(C.D.file||'')} · ${C.D.people.length}장 · ${esc(C.D.at||'')}</span>`:''}</div>`;
  if(!C)return`<p class="py-help">삼우에서 받은 「기간별 개인 근태 현황」 스캔 PDF(${pl}공장, ${+swB.ym.slice(5)}월)를 올리면 글자를 읽어서 이 근태표와 날마다 맞춰 봅니다. 한 장에 1~2초쯤 걸립니다. 스캔이라 숫자를 잘못 읽을 수 있어, 각 사람 합계 줄과 날짜별 숫자를 더한 값이 다르면 「확인 필요」로 알려 드립니다.</p>${up}`;
  const open=C.rows.filter(x=>!x.pick).length,pairs=((swPref().pdfPair||{})[pl])||{};
  const sumT=`<div class="py-wrap"><table class="py-list"><thead><tr><th>PDF 이름</th><th>근태표 이름</th><th>근무일<br><small>삼우/우리</small></th><th>연장</th><th>휴일</th><th>야간</th><th>지각조퇴</th><th>우리와 다른 날</th><th>PDF 글자 읽기</th></tr></thead><tbody>${C.ppl.map(x=>{if(x.noPdf)return`<tr><td class="ng">PDF에 없음</td><td><b>${esc(x.t.e.name)}</b><small>${esc(x.t.s.name)}</small></td><td colspan="7"></td></tr>`;const pp=x.pp;if(pp.bad)return`<tr><td class="ng">${pp.page}쪽</td><td colspan="8" class="ng">${esc(pp.bad)}</td></tr>`;
    const c=(k)=>{const bk=pp.badK||[],tk={ot:'ot',hol:'hol',night:'night'}[k],bad=tk&&bk.includes(tk),a=bad?+pp.tot[tk]:+x.S.pdf[k].toFixed(2),b=x.t?+x.S.our[k].toFixed(2):'';return`<td class="${x.t&&Math.abs(a-b)>0.01||bad?'ng':''}">${a} / ${b}${bad?`<br><small>PDF 날짜 합 ${+x.S.pdf[k].toFixed(2)}(잘못 읽음)</small>`:''}</td>`};
    return`<tr><td><b>${esc(pp.name||'?')}</b><small>${pp.page}쪽 · ${esc(pp.id||'')}</small></td><td>${x.t?`<b>${esc(x.t.e.name)}</b>`:''}${(()=>{const ch=(C.D.pair||{})[pp.page]??pairs[pp.id||pp.name]??'';return`<select data-swpdfpair="${pp.page}" data-swpdfkey="${esc(pp.id||pp.name||'')}"><option value="">${x.t?'(자동)':'(못 찾음 · 골라 주세요)'}</option><option value="-"${ch==='-'?' selected':''}>(이 쪽은 빼기)</option>${R.emps.filter(t=>t.e.name).map(t=>{const o=C.ppl.find(y=>y.t===t&&y.pp&&y.pp!==pp);return`<option value="${esc(t.e.name)}"${ch===t.e.name?' selected':''}>${esc(t.e.name)}${o?` (지금 ${o.pp.page}쪽)`:''}</option>`}).join('')}</select>`})()}${!x.t&&pp.name&&swB.gen&&swG?`<br><button type="button" class="ghost sm" data-swpdfadd="${pp.page}">근태표에 넣고 삼우대로 채우기</button>`:''}</td>${['days','ot','hol','night','late'].map(c).join('')}${(()=>{if(!x.t)return'<td></td>';const dr=C.rows.filter(r=>r.pp===pp),op=dr.filter(r=>!r.pick).length,au=(R.pdfAuto||[]).filter(a=>a.t===x.t).length;return`<td class="${op?'ng':'ok'}">${dr.length?`<b>${dr.length}일</b>${op?` (안 고른 것 ${op})`:''}`:'없음'}${au?`<br><small>연장 삼우대로 바꾼 날 ${au}일</small>`:''}</td>`})()}<td class="${pp.chk.length&&!pp.totMiss?'ng':'ok'}">${pp.chk.length?(pp.totMiss?'':'<b>확인 필요</b><br>')+pp.chk.map(esc).join('<br>'):'정상 <small>날짜 더한 값 = 합계 줄</small>'}</td></tr>`}).join('')}</tbody></table></div>`;
  const lab=(o,io)=>[o.st&&o.st!=='근무'?o.st:'',io,o.ot?`연장 ${f2(o.ot)}`:'',o.hol?`휴일 ${f2(o.hol)}`:'',o.night?`야간 ${f2(o.night)}`:'',o.late?`지각조퇴 ${f2(o.late)}`:''].filter(Boolean).join(' · ')||'(없음)';
  const io=x=>{const g=x.t.days[x.d];return g?`${g.rec.i.toTimeString().slice(0,5)}~${g.rec.o.toTimeString().slice(0,5)}`:''};
  const nL=C.rows.filter(x=>!x.pick&&x.diff.includes('지각조퇴 확인 필요')).length;const nms=[...new Set(C.rows.map(x=>x.t.e.name))].sort((a,b)=>a.localeCompare(b,'ko')),fN=nms.includes(swpView.n)?swpView.n:'',srt=swpView.s||'',rows=C.rows.filter(x=>!fN||x.t.e.name===fN).slice();
  if(srt==='d')rows.sort((a,b)=>a.d-b.d||a.t.e.name.localeCompare(b.t.e.name,'ko'));else if(srt==='n')rows.sort((a,b)=>a.t.e.name.localeCompare(b.t.e.name,'ko')||a.d-b.d);
  const ctl=`<select id="swPdfSort" title="정렬"><option value=""${srt?'':' selected'}>PDF 순서</option><option value="d"${srt==='d'?' selected':''}>날짜순</option><option value="n"${srt==='n'?' selected':''}>이름순</option></select><select id="swPdfNm" title="이름 거르기"><option value="">모든 사람</option>${nms.map(n=>`<option${n===fN?' selected':''}>${esc(n)}</option>`).join('')}</select>${fN?` <small>${esc(fN)} ${rows.length}건만 보는 중</small>`:''}`;
  const list=C.rows.length?`<div class="py-bar"><span>다른 날 ${C.rows.length}건 · 안 고른 것 ${open}건${nL?` · <b class="ng">지각조퇴 확인 필요 ${nL}건</b> (삼우와 지각·조퇴 시간이 달라 자동으로 안 바꿈)`:''}</span><button type="button" class="ghost sm" id="swPdfAll">남은 것 모두 삼우대로</button><button type="button" class="ghost sm" id="swPdfClear">고른 것 모두 풀기</button></div><div class="py-bar sw-pdf-ctl">${ctl}</div>
   <div class="py-wrap"><table class="py-list"><thead><tr><th class="sw-srt" data-swpdfsrt="d">날짜${srt==='d'?' ▲':''}</th><th class="sw-srt" data-swpdfsrt="n">이름${srt==='n'?' ▲':''}</th><th>삼우 PDF</th><th>우리 근태표</th><th>다른 것</th><th>고르기</th></tr></thead><tbody>${rows.map(x=>`<tr class="${x.pick==='p'?'done':x.pick==='o'?'ours':x.pick==='m'?'man':''}"><td>${R.M}/${x.d}(${W[new Date(R.Y,R.M-1,x.d).getDay()]})</td><td><b>${esc(x.t.e.name)}</b><small>${esc(x.t.s.name)}</small></td>
     <td>${esc(lab(x.P,x.o.in||x.o.out?`${x.o.in}~${x.o.out}`:''))}${x.o.kind?` <small>${esc(x.o.kind)}</small>`:''}</td><td>${esc(x.pick==='p'?'삼우대로 바꿈':x.pick==='m'?`직접 고침 · 연장 ${f2(x.U.ot)||0}`:lab(x.U,[x.U.c&&!['주','야'].includes(x.U.c)?x.U.c:'',io(x)].filter(Boolean).join(' ')))}</td><td class="ng">${x.pick?'':x.diff.join(', ')}</td>
     <td class="py-pick"><button type="button" class="${x.pick==='o'?'on':''}" data-swpdf="${esc(x.key)}" data-v="">우리대로</button><button type="button" class="${x.pick==='p'?'on':''}" data-swpdf="${esc(x.key)}" data-v="p">삼우대로</button><label class="sw-man">연장 <input type="number" step="0.5" min="0" max="24" inputmode="decimal" data-swpdfot="${esc(x.key)}" value="${x.pick==='m'?esc(String(x.U.ot||0)):''}" placeholder="직접"></label></td></tr>`).join('')}</tbody></table></div>`:'<div class="ml-msg">삼우 PDF와 근태표가 다른 날이 없습니다.</div>';
  const AU=R.pdfAuto||[],kp=swPref().pdfKeep||{},kept=C.rows.length?0:0;const auto=`<details class="py-pair"${AU.length?'':' hidden'}><summary><b>연장(잔업)을 삼우 PDF대로 바꾼 날 ${AU.length}건</b> <small>삼우는 17:00부터 30분 단위로 세고, 30분 잔업 인정분(잔업시간 0.5)도 연장에 넣습니다. 글자 읽기 합계가 안 맞는 사람은 자동으로 안 바꿉니다. 누르면 목록</small></summary><table class="py-list"><tbody>${AU.map(x=>`<tr><td>${R.M}/${x.d}(${W[new Date(R.Y,R.M-1,x.d).getDay()]})</td><td><b>${esc(x.t.e.name)}</b></td><td>${f2(x.from)||0} → <b>${f2(x.to)||0}</b></td><td class="py-pick"><button type="button" data-swpdfkeep="${esc(x.key)}">우리대로</button></td></tr>`).join('')}</tbody></table></details>${Object.keys(kp).some(k=>k.startsWith(swB.plant+'|'+swB.ym+'|'))?`<p class="py-help">연장을 우리대로 둔 날 ${Object.keys(kp).filter(k=>k.startsWith(swB.plant+'|'+swB.ym+'|')).length}건 <button type="button" class="ghost sm" id="swPdfKeepClear">모두 삼우대로</button></p>`:''}`;
  return`<p class="py-help">삼우 PDF(스캔)를 읽은 값과 지금 근태표를 맞춰 봅니다. 다른 값은 자동으로 바꾸지 않고 모두 「다른 날」에 빨갛게 보여 줍니다. 「삼우대로」를 누르면 그날 출근·잔업(연장)·특근(휴일)·야간·지각조퇴를 PDF 값으로 바꿉니다. 고르지 않으면 지금 근태표대로 둡니다. 숫자 옆 빨강은 합계가 다른 사람입니다.</p>${up}${sumT}${auto}${list}`}
async function swpUpload(f){if(!f||swpBusy||!swB)return;swpBusy=true;swpProg='PDF 여는 중…';const pl=swB.plant,ym=swB.ym;renderSwView();
  try{const people=await swpRead(f,(i,n)=>{swpProg=`${n}장 중 ${i}장째 읽는 중… (한 장 1~2초)`;if(swTab==='pdf')renderSwView()});const p=swPref();p.pdf=p.pdf||{};
    // 이 기기에는 최근 4달치만 둠
    const ks=Object.keys(p.pdf).filter(k=>k.startsWith(pl+'|')&&k!==pl+'|'+ym).sort();while(ks.length>3)delete p.pdf[ks.shift()];
    p.pdf[pl+'|'+ym]={file:f.name,at:new Date().toLocaleString('ko-KR'),people};let old=0;{/* v163: 다시 올려도 고른 것은 남김. 「우리대로」·직접 고친 값은 그대로, 「삼우대로」는 새 PDF 값으로 다시 채움(예전에 잘못 읽은 값이 남지 않게) */const fx=p.pdfFix||{},RP=(p.pdfRepick=p.pdfRepick||{})[pl+'|'+ym]=(p.pdfRepick||{})[pl+'|'+ym]||[];Object.keys(fx).forEach(k=>{if(k.startsWith(pl+'|'+ym+'|')&&!fx[k].m){delete fx[k];if(!RP.includes(k))RP.push(k);old++}})}swSavePref(p);/* v150: 다시 올리면 예전 PDF로 고른 것(삼우대로 등)은 지움 — 잘못 읽은 값(노영규 38)이 남아 있던 문제 */const bad=people.filter(x=>x.bad).length,chk=people.filter(x=>x.chk?.length&&!x.totMiss).length;
    swMsg(`삼우 PDF ${people.length}장을 읽었습니다.${bad?` 표를 못 찾은 쪽 ${bad}장.`:''}${chk?` 숫자를 잘못 읽었을 수 있어 확인할 사람 ${chk}명.`:''}${old?` 예전에 「삼우대로」 고른 ${old}건은 새 PDF 값으로 다시 채웁니다.`:''}`)}catch(e){swMsg('PDF를 읽지 못했습니다: '+(e.message||e),true)}finally{swpBusy=false;swpProg=''}renderSwView();await swpAutoAdd()}
$('swView').addEventListener('change',e=>{const t=e.target;if(t.id==='swPdfIn'&&t.files[0]){const f=t.files[0];t.value='';swpUpload(f);return}
  if(t.id==='swPdfSort'||t.id==='swPdfNm'){swpView[t.id==='swPdfSort'?'s':'n']=t.value;try{localStorage.setItem('erp_swpdf_view',JSON.stringify(swpView))}catch(_){}renderSwView();return}
  if(t.dataset.swpdfot!==undefined&&swRes){/* v152: 다른 날 연장을 직접 고치기 (노영규) — 그날 다른 칸은 지금 근태표 값 그대로 */const C=swpCompare(swRes),x=C&&C.rows.find(r=>r.key===t.dataset.swpdfot);if(!x)return;const p=swPref();p.pdfFix=p.pdfFix||{};p.pdfOurs=p.pdfOurs||{};const v=String(t.value).trim();
    if(v===''){delete p.pdfFix[x.key]}else{const T=x.t.v,d=x.d,n=Math.max(0,Math.round(+v*2)/2);if(!isFinite(n))return;p.pdfFix[x.key]={c:String(T[0][d]??''),ot:n>0?n:'',sp:T[2][d]??'',spo:T[3][d]??'',night:T[4][d]??'',late:T[5][d]??'',m:true};delete p.pdfOurs[x.key]}swSavePref(p);renderSwView();return}
  if(t.dataset.swpdfpair!==undefined){const p=swPref(),pl=swB?.plant,D=(p.pdf||{})[pl+'|'+swB?.ym];if(!D)return;D.pair=D.pair||{};const pg=t.dataset.swpdfpair,key=t.dataset.swpdfkey;if(t.value)D.pair[pg]=t.value;else delete D.pair[pg];
    p.pdfPair=p.pdfPair||{};const P=p.pdfPair[pl]=p.pdfPair[pl]||{};if(key){if(t.value&&t.value!=='-')P[key]=t.value;else delete P[key]}swSavePref(p);renderSwView()}});
$('swView').addEventListener('click',e=>{const th=e.target.closest('[data-swpdfsrt]');if(th){const k=th.dataset.swpdfsrt;swpView.s=swpView.s===k?'':k;try{localStorage.setItem('erp_swpdf_view',JSON.stringify(swpView))}catch(_){}renderSwView();return}const b=e.target.closest('button');if(!b||!swB)return;if(b.dataset.swpdfadd){swpAddPerson(+b.dataset.swpdfadd);return}const p=swPref();p.pdfFix=p.pdfFix||{};p.pdfOurs=p.pdfOurs||{};
  if(b.dataset.swpdfkeep){p.pdfKeep=p.pdfKeep||{};p.pdfKeep[b.dataset.swpdfkeep]=1;swSavePref(p);renderSwView();return}if(b.id==='swPdfKeepClear'){const pre=swB.plant+'|'+swB.ym+'|';Object.keys(p.pdfKeep||{}).forEach(k=>{if(k.startsWith(pre))delete p.pdfKeep[k]});swSavePref(p);renderSwView();return}
  const C=b.dataset.swpdf!==undefined||b.id==='swPdfAll'||b.id==='swPdfClear'?swpCompare(swRes):null;if(!C)return;
  const setFix=x=>{const f=swpFixOf(x.o,x.U.c,swpSat(x.d)),bk=x.pp.badK||SWP_F.filter(([k,,lb])=>(x.pp.chk||[]).some(m=>m.startsWith(lb))).map(([k])=>k),T=x.t.v,d=x.d;if(bk.includes('ot'))f.ot=T[1][d]??'';if(bk.includes('hol')){f.sp=T[2][d]??'';f.spo=T[3][d]??''}if(bk.includes('night'))f.night=T[4][d]??'';if(bk.includes('late')||bk.includes('early'))f.late=T[5][d]??'';p.pdfFix[x.key]=f;delete p.pdfOurs[x.key]};/* v150: 합계 안 맞는 칸(잘못 읽었을 수 있음)은 삼우대로 골라도 우리 값 그대로 */
  if(b.dataset.swpdf!==undefined){const x=C.rows.find(r=>r.key===b.dataset.swpdf);if(!x)return;if(b.dataset.v)setFix(x);else{delete p.pdfFix[x.key];p.pdfOurs[x.key]=1}}
  else if(b.id==='swPdfAll')C.rows.filter(x=>!x.pick).forEach(setFix);else C.rows.forEach(x=>{delete p.pdfFix[x.key];delete p.pdfOurs[x.key]});swSavePref(p);renderSwView()});
async function swImportSet(f,plant){await pyZipLib();const zip=await JSZip.loadAsync(await f.arrayBuffer()),{path}=await swPaths(zip),BN='청구내역서(생산직)';if(!path[BN])throw new Error('청구내역서(생산직) 시트가 없는 파일입니다.');
  const sst=pySst(await zip.file('xl/sharedStrings.xml')?.async('string')),x=new PyXS(await zip.file(path[BN]).async('string')),V=ref=>swCellV(x,ref,sst),p=swPref();p.set=p.set||{};const P=p.set[plant]=p.set[plant]||{};let n=0;
  for(let r=8;r<200;r++){const a=String(V('A'+r)??'').trim();if(/합계|소계/.test(a))break;const nm=String(V('C'+r)??'').trim();if(!nm)continue;const g=+V('G'+r)||0,ae=+V('AE'+r)||0,fe=[...x.cell('AE'+r).children].find(c=>c.localName==='f')?.textContent||'';
    const dm=+V('AD'+r)>0||/100000/.test([...x.cell('AD'+r).children].find(c=>c.localName==='f')?.textContent||''),ret=String(V('F'+r)??'').trim()!=='';/* v167: 그 달 퇴사자는 기숙사비를 안 받아 AD가 비어 있음 → 기숙사 안 씀으로 읽지 않음 (제우스 10월 퇴사로 적혔다가 11월에도 일함 → 11월 기숙사비 빠졌음, 사용자 12-02) */
    P[swNorm(nm)]={kor:/209\s*\/\s*12/.test(fe)||(g>0&&Math.abs(ae-g*209/12)<1),dorm:dm||(ret?(P[swNorm(nm)]?.dorm??true):false),aa:+V('AA'+r)||0,ac:+V('AC'+r)||0,h:+V('H'+r)||0,g,dept:swDeptClean(V('B'+r))};n++}
  try{const list=await xlReadComments(zip,path[BN]);p.setMemo=p.setMemo||{};p.setMemo[plant]=xlMemoSplit(list,8,R=>{const v=String(V('C'+R)??'').trim();return v&&!/합계|소계/.test(String(V('A'+R)??''))?swNorm(v):''})}catch(e){console.warn('memo',e)}
  swSavePref(p);return n}
let swGenNext=null;async function swGen(ym){if(!swG)return;if(swGenBusy){swGenNext=ym||'';return}swGenBusy=true;const plant=swPlantNow();swMsg('기본 틀에 가치업 사람을 넣는 중…');
  try{swB=await swMakeBook(plant,ym||swAutoYm(plant));swB.label=`✓ 기본 틀로 만듦 · ${swIsDh(plant)?'대한전선 '+DH_TEAM[plant]:'삼우 '+plant+'공장'} ${+swB.ym.slice(5)}월 · ${swB.genPeople.length}명`;$('swNameB').textContent=swB.label;swMsg('')}catch(e){swMsg(e.message||String(e),true)}finally{swGenBusy=false}if(swpPending&&swB&&!swB.dh&&swGenNext==null){const f=swpPending;swpPending=null;swTab='pdf';setTimeout(()=>swpUpload(f),0)}if(swGenNext!=null){const n=swGenNext;swGenNext=null;return swGen(n||swB?.ym)}renderSwView()}
// 매크로 계산 그대로: 하루 기록 → 출근 글자·잔업·특근·특근잔업·야간·지각조퇴
function swNightH(s,e){if(e<s)e=new Date(+e+864e5);let ns=swAt(s,22);if(s<ns&&e<ns)ns=swAt(s,22,-1);if(e<=ns)return 0;let h=swRD(+e-ns)-1;if(h<0)h=0;if(h>7)h=7;return h}
function swLunchMin(f,t){if(t<=f)return 0;let m=swMin(f,t);const ls=swAt(f,12),le=swAt(f,13),os=f>ls?f:ls,oe=t<le?t:le;if(oe>os)m-=swMin(os,oe);return Math.max(0,m)}
function swLateEarly(s,e){let late=0,early=0;
  if(s.getHours()>=15){const ws=swAt(s,20),we=swAt(s,4,1);if(e<ws)e=new Date(+e+864e5);if(s>ws)late=swMin(ws,s);if(e<we)early=swMin(e,we)}
  else{const ws=swAt(s,8),we=swAt(s,17);if(s>ws)late=swLunchMin(ws,s);if(e<we)early=swLunchMin(e,we)}
  return Math.floor(late/30)*0.5+(early>0?Math.ceil(early/30)*0.5:0)}
// v125 대한전선 하루 규칙 (10월 출하반·포장반 파일에서 찾음): 평일 출근 = 주 + 잔업 1(시각 상관없이) · 토요일·공휴일 출근 = 특근 8시간(7시부터 세서 점심 1시간 빼고 8시간 넘으면 시간 단위 반올림, 가나안요청 특근 승인이 있으면 그 시간) · 평일 공휴일 = 유급
function dhSp(rec){let s=rec.i,e=rec.o;if(e<s)e=new Date(+e+864e5);const st=swAt(s,7);if(s<st)s=st;return Math.max(8,Math.round(Math.max(0,e-s)/36e5-1))}
function dhDay(rec,kind){const o={code:null,ot:0,sp:0,spo:0,night:0,late:0,tot:swRD(Math.max(0,+rec.o-rec.i))};if(kind==='wk'){o.code='주';o.ot=1}else{const h=dhSp(rec);/* v156: 특근 8시간 넘으면 특근잔업 */o.sp=Math.min(h,8);o.spo=h>8?+(h-8).toFixed(2):0;if(kind==='hol')o.code='유급'}return o}
function dhCalH(ev,def){const m=String(ev.title||'').match(/(\d{1,2}):(\d{2})\s*~\s*(\d{1,2}):(\d{2})/);if(!m)return def;let h=(+m[3]*60+ +m[4]-(+m[1]*60+ +m[2]))/60;if(h<0)h+=24;h=Math.floor(h*2)/2;return h>0?h:def}
// 공유달력(연차·반차·조출·잔업·특근) + 가치업 안 찍힌 평일은 주(잔업 1)로 넣고 목록에 표시 + 퇴사 다음 날 「퇴사」
function dhFill(t,e,c){const {last,ymd,wdOf,isHol,after,before,set0,norec,calNote}=c,M=+swB.ym.slice(5),nm=swNorm(e.name),emp=employees.find(x=>siteOf(x)==='대한전선'&&swNorm(x.name)===nm);
  const evs=calendarEvents.filter(ev=>['연차','휴가','조출','잔업','특근'].includes(ev.event_type)&&(emp&&ev.employee_id?ev.employee_id===emp.id:(!ev.employee_id&&swNorm(ev.title||'').includes(nm)&&(!ev.site||ev.site==='대한전선'))));
  const on=(ev,d)=>ymd(d)>=ev.start_date&&ymd(d)<=(ev.end_date||ev.start_date),V=(i,d)=>String(t.v[i][d]??''),blank=v=>v===''||v==='?';
  for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||after(d)||before(d))continue;const w=wdOf(d),wk=w>0&&w<6&&!isHol(d);if(!wk)continue;
    evs.filter(ev=>(ev.event_type==='연차'||ev.event_type==='휴가')&&on(ev,d)).forEach(ev=>{const half=Number(ev.leave_days)===0.5||/반차/.test(ev.title||'');
      if(half){if(blank(V(0,d)))set0(t,0,d,'주');set0(t,1,d,'');calNote.push(`${e.name} ${M}/${d} 반차`)}
      else if(blank(V(0,d))){set0(t,0,d,'유급');calNote.push(`${e.name} ${M}/${d} 연차`)}});
    if(blank(V(0,d))){const key=`${swB.plant}|${swB.ym}|${t.s.name}|${e.name}|${d}|nr`,pick=(swPref().dec||{})[key]||'';norec.push({t,d,key,pick});
      if(pick==='주'){set0(t,0,d,'주');set0(t,1,d,1)}else if(pick==='반차'){set0(t,0,d,'주');set0(t,1,d,'')}else if(pick)set0(t,0,d,pick);else set0(t,0,d,'?')}}
  for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||after(d)||before(d))continue;
    evs.filter(ev=>['조출','잔업','특근'].includes(ev.event_type)&&on(ev,d)).forEach(ev=>{const T=ev.event_type;
      if(T==='특근'){let h=dhCalH(ev,8);if(h>8)h-=1;/* v156: 8시간 넘는 건 특근잔업 줄로 (26년 2/7 박진수 특근 8+특근잔업 1, 사용자 12-02) */set0(t,2,d,Math.min(h,8));set0(t,3,d,h>8?+(h-8).toFixed(2):'');calNote.push(`${e.name} ${M}/${d} 특근 ${h}`)}
      else if(V(0,d)==='주'){const h=dhCalH(ev,1);set0(t,1,d,(+t.v[1][d]||0)+h);calNote.push(`${e.name} ${M}/${d} ${T} +${h}`)}})}
  if(e.retire&&e.retire.startsWith(swB.ym)){const d=+e.retire.slice(8)+1;if(d<=last&&t.s.cols.has(d))set0(t,0,d,'퇴사')}}
function swDay(rec,kind,dept,fromStart){let s=rec.i,e=rec.o;if(e<s)e=new Date(+e+864e5);const sl=/슬리터/.test(dept||'');if(fromStart){const st=s.getHours()>=15?swAt(s,20):swAt(s,sl?7:8);if(s<st)s=st}let tot=swRD(+e-s);const code=s.getHours()>=15?'야':'주',night=code==='야'?swNightH(s,e):0;
  const o={code:null,ot:0,sp:0,spo:0,night,late:0,tot};
  if(kind==='hol'||kind==='hols'||kind==='sun'){tot=Math.max(0,tot-1);o.sp=Math.min(tot,8);o.spo=Math.max(0,tot-8);if(kind==='hol')o.code='유급'}
  else if(kind==='sat'){o.sp=Math.max(0,tot-1)}
  else{o.code=code;o.ot=Math.max(0,tot-(fromStart&&sl&&code==='주'?8:9));if(!/슬리터/.test(dept||''))o.late=swLateEarly(s,e)}
  return o}
function swHolKey(){return(swB.plant||'')+'|'+swB.ym}
function swHolSet(){const p=swPref(),ym=swB.ym,saved=(p.hol||{})[swHolKey()];if(saved)return new Set(saved);
  const set=new Set([...PY_HOL,...SW_HOL_EXTRA,...swB.holSheet].filter(d=>d.startsWith(ym+'-')));swB.sheets.forEach(s=>s.pinkHead.forEach(d=>{const w=new Date(+ym.slice(0,4),+ym.slice(5)-1,d).getDay();if(w!==0)set.add(`${ym}-${String(d).padStart(2,'0')}`)}));return set}
// 계산: 사람마다 날 칸 새 값
function swCompute(){if(!swB)return null;const p=swPref(),Y=+swB.ym.slice(0,4),M=+swB.ym.slice(5),last=new Date(Y,M,0).getDate(),hol=swHolSet(),keepHalf=false;
  const ymd=d=>`${swB.ym}-${String(d).padStart(2,'0')}`,wdOf=d=>new Date(Y,M-1,d).getDay();
  const isHol=d=>hol.has(ymd(d));
  const put=h=>h<=0||(!keepHalf&&h<=0.5)?'':Math.abs(h-Math.round(h))<1e-4?Math.round(h):h;
  const emps=[],used=new Set(),warn=[],absent=[],absentSkip=[],norec=[],calNote=[],lateDiff=[],lateSame=[],lateNo=[];
  swB.sheets.forEach(s=>{const bad=[...s.cols.keys()].filter(d=>d<=last&&s.wd[d]&&s.wd[d]!=='일월화수목금토'[wdOf(d)]);if(bad.length)warn.push(`${s.name}: ${bad.slice(0,3).join('·')}일 요일이 ${M}월 달력과 다릅니다 (파일 달 확인)`);
    s.emps.forEach(e=>{const v=e.v.map(o=>({...o})),ch=new Set(),set=(i,d,val)=>{if(v[i][d]!==val){v[i][d]=val;ch.add(i+':'+d)}};
      // 매크로 첫 단계: 「?」 지우기
      s.cols.forEach((c,d)=>{for(let i=0;i<6;i++)if(v[i][d]==='?'){v[i][d]='';ch.add(i+':'+d)}});
      emps.push({s,e,v,ch,g:null,days:{}})})});
  // 가치업 사람 → 근태표 줄 (이름 같고 부서 비슷 → 없으면 이름만)
  const halfs=[],dec=p.dec||{},skipped=[],other=[],pair=p.pair||{},pk=t=>`${swB.plant}|${t.s.name}|${t.e.name}`,paired=new Map();
  emps.forEach(t=>{const k=pair[pk(t)];if(t.e.name&&k&&swG?.has(k)&&!paired.has(k))paired.set(k,t)});const pairedT=new Set(paired.values());
  function fillG(t,g){t.g=g;used.add(g.key);const s=t.s;
    g.recs.forEach((rec,d0)=>{if(!d0.startsWith(swB.ym+'-'))return;const d=+d0.slice(8);if(!s.cols.has(d)||d>last)return;
      const w=wdOf(d),kind=w===0?'sun':isHol(d)?(w===6?'hols':'hol'):w===6?'sat':'wk',o=swB.dh?dhDay(rec,kind):swDay(rec,kind,t.e.dept,p.fromStart!==false);t.days[d]={rec,o,kind};
      if(o.code)set0(t,0,d,o.code);[o.ot,o.sp,o.spo,o.night].forEach((h,j)=>{const i=j+1;if(h>0&&h<=0.5){const key=`${swB.plant}|${swB.ym}|${t.s.name}|${t.e.name}|${d}|h${i}`,keep=i===1&&!swB.dh&&swLocal(t.e.name);if(!keep)halfs.push({t,d,i,h,key,pick:dec[key]||''});set0(t,i,d,keep?h:'')}else set0(t,i,d,put(h))});set0(t,5,d,o.late>0?o.late:'')})}
  (swG?[...swG.values()]:[]).forEach(g=>{if(paired.has(g.key)){fillG(paired.get(g.key),g);return}let hit=false;
    swB.sheets.forEach(s=>{const cand=emps.filter(x=>x.s===s&&x.e.name&&!x.g&&!pairedT.has(x));const nm=swNorm(g.name),dp=swNorm(g.dept);
      const t=cand.find(x=>swNorm(x.e.name)===nm&&(!dp||dp.includes(swNorm(x.e.dept))||swNorm(x.e.dept).includes(dp)))||cand.find(x=>swNorm(x.e.name)===nm);if(!t)return;
      hit=true;fillG(t,g)});
    if(!hit&&[...g.recs.keys()].some(k=>k.startsWith(swB.ym+'-'))){if(swB.dh){if(swB.plant&&dhTeamOf(g)!==swB.plant)other.push(g);else skipped.push(g);return}const gp=swGPlant(g);if(gp&&swB.plant&&gp!==swB.plant)other.push(g);else skipped.push(g)}});
  function set0(t,i,d,val){if(t.v[i][d]!==val){t.v[i][d]=val;t.ch.add(i+':'+d)}}
  // 공휴일 유급 · 주휴 · 빠진 날 「?」
  const badFix=[],pdfAuto=[],pdfMap=swB.dh?new Map():swpMap(emps.filter(t=>t.e.name));emps.forEach(t=>{const e=t.e;if(!e.name)return;{const fx=p.pdfFix||{},keep=p.pdfKeep||{},z=v=>v===''||v==null?'':v,pp=pdfMap.get(t);for(let d=1;d<=last;d++){const k=`${swB.plant}|${swB.ym}|${t.s.name}|${e.name}|${d}`,o=swB.dh?null:swpGet(fx,k);if(!t.s.cols.has(d))continue;
      // v137: 삼우 PDF가 있으면 연장(잔업)은 삼우 PDF대로 (사용자 결정: 삼우 규칙). 둘 다 출근한 날만, 「우리대로」 고른 날은 그대로
      if(false&&!o&&pp&&!keep[k]){/* v150: 사용자 결정 — 절대 자동으로 삼우대로 안 바꿈, 고른 것만 */const r=pp.rows.find(x=>x.d===d),c=String(t.v[0][d]??'');if(r&&swpState(r)==='근무'&&['주','야'].includes(c)&&r.ot<=12&&!(pp.badK?pp.badK.includes('ot'):(pp.chk||[]).some(x=>x.startsWith('연장')))){const was=+t.v[1][d]||0;if(Math.abs(was-r.ot)>0.01){set0(t,1,d,r.ot>0?r.ot:'');pdfAuto.push({t,d,from:was,to:r.ot,key:k})}}}
      if(o&&[o.ot,o.sp,o.spo,o.night,o.late].some(v=>+v>24)){/* v152: 하루 24시간 넘는 값 = 예전에 PDF를 잘못 읽은 값(노영규 11/10 3.00→38)으로 고른 것 → 버림 */delete fx[k];badFix.push(`${e.name} ${M}/${d} 연장 ${o.ot}`);continue}
      if(!o)continue;set0(t,0,d,z(o.c));set0(t,1,d,z(o.ot));set0(t,2,d,z(o.sp));set0(t,3,d,z(o.spo));set0(t,4,d,z(o.night));set0(t,5,d,z(o.late))}}const after=d=>e.retire&&ymd(d)>e.retire,before=d=>e.hire&&ymd(d)<e.hire;
    /* v155: 삼우는 토요일(공휴일 아닌 날)은 8시간 넘어도 특근잔업으로 안 나누고 전부 특근 (사용자 12-02) — 파일 값·삼우대로 고른 값 모두 */
    if(!swB.dh)for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||wdOf(d)!==6||isHol(d))continue;const so=+t.v[3][d]||0;if(so>0){set0(t,2,d,+((+t.v[2][d]||0)+so).toFixed(2));set0(t,3,d,'')}}
    for(let d=1;d<=last;d++){if(!t.s.cols.has(d))continue;const w=wdOf(d);if(w===0||w===6||!isHol(d)||after(d)||before(d))continue;const v=String(t.v[0][d]??'');if(v===''||v==='?')set0(t,0,d,'유급')}
    // v123: 공유달력 '결근' 일정 → 출근칸 무급 (가치업 출근 기록 없는 날만)
    {const site=swB.dh?'대한전선':swB.plant?`삼우${swB.plant}공장`:'',nm=swNorm(e.name),emp=employees.find(x=>(!site||siteOf(x)===site)&&swNorm(x.name)===nm);
      calendarEvents.filter(ev=>ev.event_type==='결근'&&(emp&&ev.employee_id?ev.employee_id===emp.id:(!ev.employee_id&&swNorm(ev.title||'').includes(nm)&&(!site||!ev.site||ev.site===site)))).forEach(ev=>{
        for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||ymd(d)<ev.start_date||ymd(d)>(ev.end_date||ev.start_date)||new Date(Y,M-1,d).getDay()%6===0)continue;const v=String(t.v[0][d]??''); // v149: 토·일은 결근이어도 무급 안 넣음
          if(v===''||v==='?'||v==='무급'){set0(t,0,d,'무급');absent.push(`${e.name} ${M}/${d}`)}else absentSkip.push(`${e.name} ${M}/${d}(${v})`)}})}
    // v129: 공유달력 '지각/조퇴'(직원+시간) → 지각·조퇴 줄(6째 줄). 달력 값이 우선, 가치업 계산과 다르면 알림 (삼우1·2공장)
    if(!swB.dh){const site=swB.plant?`삼우${swB.plant}공장`:'',nm=swNorm(e.name),emp=employees.find(x=>(!site||siteOf(x)===site)&&swNorm(x.name)===nm),per={};
      calendarEvents.filter(ev=>ev.event_type==='지각/조퇴'&&(emp&&ev.employee_id?ev.employee_id===emp.id:(!ev.employee_id&&swNorm(ev.title||'').includes(nm)&&(!site||!ev.site||ev.site===site)))).forEach(ev=>{const h=calLateHours(ev.title);
        for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||ymd(d)<ev.start_date||ymd(d)>(ev.end_date||ev.start_date))continue;if(!h){lateNo.push(`${e.name} ${M}/${d}(${ev.title})`);continue}per[d]=(per[d]||0)+h}});
      Object.entries(per).forEach(([d,h])=>{d=+d;const g=+t.v[5][d]||0;set0(t,5,d,h);if(Math.abs(g-h)>1e-6)lateDiff.push(`${e.name} ${M}/${d} 달력 ${h}시간${g?` (가치업 계산 ${g}시간)`:' (가치업 계산 없음)'}`);else lateSame.push(`${e.name} ${M}/${d}`)})}
    if(swB.dh)dhFill(t,e,{last,ymd,wdOf,isHol,after,before,set0,norec,calNote});
    const gPrev=t.g&&[...t.g.recs.keys()].some(k=>k<swB.ym+'-01');
    for(let d=1;d<=last;d++){if(!t.s.cols.has(d)||wdOf(d)!==0)continue;const sun=new Date(Y,M-1,d);let ok=!(e.retire&&swYmd(sun)>e.retire);
      const mon=new Date(Y,M-1,d-6);if(ok&&e.hire&&swYmd(mon)<e.hire)ok=false;
      for(let k=6;k>=2&&ok;k--){const dt=new Date(Y,M-1,d-k);if(dt.getMonth()===M-1){const v=String(t.v[0][dt.getDate()]??'');if(!['주','야','유급','주휴'].includes(v))ok=false}
        else if(!swB.dh){const y=swYmd(dt);if(gPrev&&!t.g.recs.has(y)&&!PY_HOL.includes(y)&&!SW_HOL_EXTRA.includes(y))ok=false}}
      const cur=String(t.v[0][d]??'');if(ok){if(cur!=='주'&&cur!=='야')set0(t,0,d,'주휴')}else if(cur==='주휴')set0(t,0,d,'')}
    for(let d=1;d<=last;d++){if(!t.s.cols.has(d))continue;const w=wdOf(d);if(w===0||w===6||after(d)||before(d)||e.pink.has(d))continue;if(String(t.v[0][d]??'')==='')set0(t,0,d,'?')}});
  // v115: 세원처럼 맞춰보기 — 올린 파일에 이미 적힌 날과 가치업 계산이 다르면 「다른 날」. 기본은 파일대로, 「기록대로」 고르면 계산값(사용자 12-01). 파일이 빈 날은 계산값을 그냥 넣음
  const diffs=[],blank=v=>v===''||v==null||v==='?',same=(a,b)=>(blank(a)&&blank(b))||String(a)===String(b);
  emps.forEach(t=>{const e=t.e,o=e.v;t.f=t.v.map(r=>({...r}));t.diff={};if(!e.name){t.ch=new Set(t.ch);return}
    t.s.cols.forEach((c,d)=>{if(d>last)return;let has=false,dif=false;for(let i=0;i<6;i++){if(!blank(o[i][d]))has=true;if(!same(o[i][d],t.v[i][d]))dif=true}
      if(has&&dif){const key=`${swB.plant}|${swB.ym}|${t.s.name}|${e.name}|${d}`,pick=dec[key]||'';t.diff[d]={key,pick};diffs.push({t,d,key,pick});if(pick!=='g')for(let i=0;i<6;i++)t.f[i][d]=o[i][d]==='?'?'':o[i][d]}});
    t.ch=new Set();t.s.cols.forEach((c,d)=>{for(let i=0;i<6;i++)if(String(t.f[i][d]??'')!==String(o[i][d]??''))t.ch.add(i+':'+d)})});
  const q=[];if(swB.dh)norec.forEach(x=>q.push(x));else emps.forEach(t=>{if(!t.e.name)return;for(let d=1;d<=last;d++)if(t.f[0][d]==='?')q.push({t,d})});if(calNote.length)warn.push(`공유달력에서 가져온 것: ${calNote.join(', ')}`);
  if(badFix.length){swSavePref(p);warn.push(`예전에 PDF를 잘못 읽은 값(하루 24시간 넘음)으로 고른 날 ${badFix.length}건을 지웠습니다: ${badFix.join(', ')}. 지금은 가치업 값입니다 — 삼우 PDF 비교에서 다시 고르거나 연장을 직접 고쳐 주세요.`)}
  if(absent.length)warn.push(`공유달력 결근 → 무급으로 넣은 날 ${absent.length}건: ${absent.join(', ')}`);if(lateDiff.length)warn.push(`공유달력 지각·조퇴 시간으로 넣은 날 ${lateDiff.length}건: ${lateDiff.join(', ')}`);/* v160: 맞는 것(가치업과 같은 날)은 안 보여 줌 (사용자 12-02) */if(lateNo.length)warn.push(`공유달력 지각·조퇴인데 시간이 없어 못 넣은 날(일정 열어 시간 고르기): ${lateNo.join(', ')}`);if(absentSkip.length)warn.push(`공유달력엔 결근인데 출근 기록이 있어 그대로 둔 날: ${absentSkip.join(', ')}`);if(calendarLoadError)warn.push('공유달력을 못 불러와 결근(무급)을 확인하지 못했습니다.');
  return{emps:emps.filter(t=>t.e.name),all:emps,absent,skipped,other,q,hol,last,warn,Y,M,diffs,halfs,pdfAuto,noG:emps.filter(t=>t.e.name&&!t.g)}}
// 엑셀 받기: 올린 파일에 바뀐 칸만 쓰고 수식 값 다시 계산
// v133: 근태표 엑셀 받을 때 근태 시트는 확대/축소 배율 55%, 청구내역서 시트는 100% (사용자 요청)
function xlZoomXml(t,z){return String(t).replace(/<sheetView\b([^>]*?)(\/?)>/g,(m,a,sl)=>{a=a.replace(/\s(zoomScale|zoomScaleNormal|zoomScalePageLayoutView|zoomScaleSheetLayoutView)="[^"]*"/g,'');return`<sheetView${a} zoomScale="${z}" zoomScaleNormal="${z}" zoomScalePageLayoutView="${z}" zoomScaleSheetLayoutView="${z}"${sl}>`})}
async function xlZoomZip(zip){const{path}=await swPaths(zip);for(const[n,f]of Object.entries(path))if(zip.file(f))zip.file(f,xlZoomXml(await zip.file(f).async('string'),/청구/.test(n)?100:55))}
/* v170: 엑셀 만들기와 명세서가 같이 쓰도록 계산 부분을 나눔 */async function swCalcWS(){await pyZipLib();const zip=await JSZip.loadAsync(swB.buf),{path}=await swPaths(zip);
  const SD=swStyles(await zip.file('xl/styles.xml').async('string')),noFill=new Map();
  const toNoFill=s=>{if(s==null)return s;if(noFill.has(s))return noFill.get(s);const xf=SD.xfs[+s];if(!xf||(xf.getAttribute('fillId')||'0')==='0'){noFill.set(s,s);return s}const n=xf.cloneNode(true);n.setAttribute('fillId','0');const xe=SD.q('cellXfs');xe.appendChild(n);xe.setAttribute('count',xe.children.length);SD.xfs.push(n);const id=String(xe.children.length-1);noFill.set(s,id);return id};
  const WS={};for(const n of Object.keys(path))WS[n]=new PyXS(await zip.file(path[n]).async('string'));
  swRes.all.forEach(t=>{const x=WS[t.s.name];t.ch.forEach(k=>{const[i,d]=k.split(':').map(Number),ref=xlCol(t.s.cols.get(d))+(t.e.row+i),val=t.f[i][d];
    if(val===''||val==null)x.clear(ref);else x.set(ref,val);if(i===0&&val==='?'){const c=x.cell(ref);c.setAttribute('s',toNoFill(c.getAttribute('s')))}})});
  {const Y=+swB.ym.slice(0,4),M=+swB.ym.slice(5),last=new Date(Y,M,0).getDate();swB.sheets.forEach(sh=>{const x=WS[sh.name],c1=sh.cols.get(1);if(x&&c1!=null&&last<31)x.hideCols(c1+1+last,c1+31)})} // v127: 30일·31일 없는 달은 빈 날짜 열 숨김
  const sst=pySst(await zip.file('xl/sharedStrings.xml')?.async('string')),cr=pyXlCalc(WS,sst);if(cr.err)console.warn('수식 계산 못 한 칸',cr.err,cr.errs);return{zip,path,WS,SD,sst,cr}}
/* v200: 받는 엑셀 청구내역서를 실제 파일처럼 — 파일은 J 결근무휴·AE 외국인 만근수당을 손으로 친 숫자, AD 기숙사비는 결근 없으면 숫자 100000·있으면 =INT(100000/208*I)
   (26년 10월 1공장 파일 13행 미카일2·21행 박알레라). ERP가 계산한 값을 숫자로 넣음. 한국인 만근수당 =G*209/12는 파일도 수식이라 그대로 */
function swBillToFile(WS,path){if(!swB||swB.dh)return;const x=WS['청구내역서(생산직)'];if(!x)return;
  const fOf=ref=>{const c=x.cell(ref);return[...c.children].find(k=>k.localName==='f')?.textContent||''},vOf=ref=>{const c=x.cell(ref),v=[...c.children].find(k=>k.localName==='v');if(!v)return'';const t=c.getAttribute('t');if(t==='str'||t==='e')return v.textContent;return v.textContent===''?'':+v.textContent};
  const mh=swNum(vOf(swB.plant==='2'?'Y2':'AE2'))||208,ym=swB.ym,yymm=ym?ym.slice(2,4)+'.'+ym.slice(5,7):'';
  for(let r=8;r<=200;r++){const nm=String(vOf('C'+r)||x.cell('C'+r).textContent||'').trim();if(/^합\s*계|^계$/.test(nm))break;if(!nm)continue;
    const jf=fOf('J'+r);if(/COUNTIF/.test(jf)){const v=vOf('J'+r);if(v===''||v===0)x.clear('J'+r);else x.set('J'+r,+v)}
    const j=vOf('J'+r),noAbs=j===''||j===0;
    const ae=fOf('AE'+r);if(/^IF\(J\d+="",G\d+\*8,""\)$/.test(ae)){const v=vOf('AE'+r);if(v===''||v==null)x.clear('AE'+r);else x.set('AE'+r,+v)}
    const ad=fOf('AD'+r);if(/^(IF\(J\d+="",100000,)?INT\(100000\//.test(ad)){const hire=String(vOf('E'+r)||x.cell('E'+r).textContent||'').trim(),newM=!!yymm&&hire.startsWith(yymm);
      if(noAbs&&!newM)x.set('AD'+r,100000);else{const I=swNum(vOf('I'+r));x.set('AD'+r,Math.floor(100000/mh*I),`INT(100000/${mh}*I${r})`)}}}}
async function swExport(){if(!swB||!swRes)return;const{zip,path,WS,SD,cr}=await swCalcWS();swBillToFile(WS,path);
  Object.entries(WS).forEach(([n,x])=>zip.file(path[n],x.xml()));zip.file('xl/styles.xml',new XMLSerializer().serializeToString(SD.d));
  let wbx=await zip.file('xl/workbook.xml').async('string');wbx=/<calcPr\b/.test(wbx)?wbx.replace(/<calcPr\b([^>]*?)\s*(\/?)>/,(m,a,sl)=>`<calcPr${a.replace(/\sfullCalcOnLoad="[^"]*"/,'')} fullCalcOnLoad="1"${sl?'/':''}>`):wbx.replace('</workbook>','<calcPr fullCalcOnLoad="1"/></workbook>');zip.file('xl/workbook.xml',wbx);
  zip.remove('xl/calcChain.xml');let ct=await zip.file('[Content_Types].xml').async('string');ct=ct.replace(/<Override [^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/,'');zip.file('[Content_Types].xml',ct);
  let rl=await zip.file('xl/_rels/workbook.xml.rels').async('string');rl=rl.replace(/<Relationship [^>]*Target="[^"]*calcChain\.xml"[^>]*\/>/,'');zip.file('xl/_rels/workbook.xml.rels',rl);
  await xlZoomZip(zip);const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',compression:'DEFLATE'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=swB.gen?swB.file:swB.file.replace(/\.(xlsx|xlsm)$/i,'')+'_근태자동.xlsx';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);return cr}
// v127: 대한전선 출하반·포장반 두 파일 한 번에 받기 — 가치업은 하나, 반마다 근태내역서(올린 파일 또는 기본 틀)
function dhSwapTo(pl){swGUse(pl);if(swB&&swB.plant===pl)return;if(swB&&swB.plant)swBy[swB.plant]=swB;swB=swBy[pl]||null;delete swBy[pl]}
async function dhExportBoth(){const cur=dhTeamSel,ym=swB?.ym;const no=[];
  try{for(const pl of ['c','p']){dhTeamSel=pl;dhSwapTo(pl);
    if(!swB){if(!swG){no.push(DH_TEAM[pl]);continue}swB=await swMakeBook(pl,ym||swAutoYm(pl));swB.label=`✓ 기본 틀로 만듦 · 대한전선 ${DH_TEAM[pl]} ${+swB.ym.slice(5)}월 · ${swB.genPeople.length}명`}
    swRes=swCompute();await swExport();await new Promise(r=>setTimeout(r,800))}}
  finally{dhTeamSel=cur;dhSwapTo(cur);$('swNameB').textContent=swB?.label||SW_NAMEB0}
  if(no.length)alert(`${no.join('·')}은 근태내역서도 가치업도 없어 못 만들었습니다.`)}
function swCellLabel(t,d,src){const v=src||t.f,a=v[0][d],n=[v[1][d]&&'잔'+v[1][d],v[2][d]&&'특'+v[2][d],v[3][d]&&'특잔'+v[3][d],v[4][d]&&'야'+v[4][d],v[5][d]&&'지'+v[5][d]].filter(Boolean);return{a:String(a??''),n}}
/* v163: 안내 한 줄에 사람이 여럿이면 한 사람당 한 줄로 (사용자 12-02) — 「제목: 가, 나, 다」 → 제목 + 목록. 「이름 날짜」 꼴은 사람별로 날짜를 모으고, 부서 다름은 표로 */
function swWarnSplit(t){const out=[];let d=0,cur='';for(let i=0;i<t.length;i++){const c=t[i];if(c==='('||c==='[')d++;else if(c===')'||c===']')d--;if(d===0&&t.startsWith(', ',i)){out.push(cur);cur='';i++;continue}cur+=c}if(cur)out.push(cur);return out.map(x=>x.trim()).filter(Boolean)}
function swWarnHtml(w){const i=w.indexOf(': ');if(i<0)return`<div class="sw-wl">${esc(w)}</div>`;const head=w.slice(0,i),items=swWarnSplit(w.slice(i+2));if(items.length<2)return`<div class="sw-wl">${esc(w)}</div>`;
  const dd=items.map(x=>x.match(/^(.+?)\(지난달 청구 (.*?) \/ ERP (.*?)\)$/));
  if(dd.every(Boolean))return`<div class="sw-wl"><b>${esc(head)}</b><table class="sw-wt"><thead><tr><th>이름</th><th>지난달 청구 부서</th><th>ERP 부서</th></tr></thead><tbody>${dd.map(m=>`<tr><td>${esc(m[1])}</td><td>${esc(m[2])}</td><td>${esc(m[3])}</td></tr>`).join('')}</tbody></table></div>`;
  const nd=items.map(x=>x.match(/^(.+?)\s+(\d{1,2}\/\d{1,2}(?:\([^)]*\))?)$/));
  if(nd.every(Boolean)){const g=new Map();nd.forEach(m=>{if(!g.has(m[1]))g.set(m[1],[]);g.get(m[1]).push(m[2])});return`<div class="sw-wl"><b>${esc(head)}</b><ul class="sw-wu">${[...g].map(([n,ds])=>`<li><b>${esc(n)}</b> ${esc(ds.join(', '))}${ds.length>1?` <small>(${ds.length}일)</small>`:''}</li>`).join('')}</ul></div>`}
  return`<div class="sw-wl"><b>${esc(head)}</b><ul class="sw-wu">${items.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`}
let swCalTried=false,swpAutoK='';function renderSwView(){keepScroll('swOut',()=>swTab+'|'+(swB?swB.plant+'|'+swB.ym:''),swViewDraw)}
function swViewDraw(){if(!isSwTab())return;let swMoved=false;showErpView('swView');{/* v166: 이미 올린 PDF도 한 번은 자동 넣기 확인 */const D=swB&&!swpBusy&&(swPref().pdf||{})[swB.plant+'|'+swB.ym],k=D?swB.plant+'|'+swB.ym+'|'+D.at+'|'+(swB.gen?1:0):'';if(k&&k!==swpAutoK){swpAutoK=k;setTimeout(()=>swpAutoAdd(),0)}}show($('addBtn'),false);setTimeout(swSaveUi,0);autoSaveLater('sw');if(!swCalTried&&!calendarEvents.length&&!calendarLoadError){swCalTried=true;loadCalendarEvents(true).then(()=>renderSwView());}{const pl=swPlantNow();{const tb=$('dhTeamBar');if(tb){tb.classList.toggle('hidden',!swIsDh(pl));tb.querySelectorAll('button[data-dht]').forEach(b=>b.classList.toggle('on',b.dataset.dht===pl))}show($('swX2'),swIsDh(pl));show($('swDg'),!swIsDh(pl));show($('swDgImpL'),!swIsDh(pl))}if(!swGenBusy)swMoved=swGUse(pl);$("swTitle")&&($("swTitle").textContent=swIsDh(pl)?`대한전선 근태내역서 만들기`:`삼우 ${pl}공장 근태표 만들기`);{const D=$("swDesc");if(D){D.dataset.sw=D.dataset.sw||D.textContent;D.textContent=swIsDh(pl)?"위에서 출하반·포장반을 고르세요. 가치업 근무기록은 한 번만 넣으면 두 반 모두 대한전선 근태내역서 기본 틀에 그 반 사람을 넣어 그 달 파일을 만듭니다. 평일 출근은 주+잔업 1, 토요일·공휴일 출근은 특근, 공휴일은 유급, 꽉 채운 주의 일요일은 주휴. 가나안요청 승인 조출·잔업·특근과 공유달력 연차·반차·결근도 넣습니다. 출퇴근이 안 찍힌 평일은 「기록 없는 날」에서 골라 주세요.":""/* v160: 삼우 설명 글은 뺌 (사용자 12-02) */;D.classList.toggle("hidden",!swIsDh(pl))}}/* v194: 대한전선은 비교할 근태 파일 없이 가치업 기록으로만 함 → ① 칸 숨김 (사용자 12-03) */{const dB=$("swDropB"),b=dB?.querySelector("b");if(b)b.textContent="① 이달의 삼우 근태파일 PDF";if(dB){dB.classList.toggle("hidden",swIsDh(pl));dB.parentElement.classList.toggle("one",swIsDh(pl))}const g=$("swDropG")?.querySelector("b");if(g&&g.firstChild&&g.firstChild.nodeType===3)g.firstChild.textContent=swIsDh(pl)?"가치업 근무기록 ":"② 가치업 근무기록 "}if(!swGenBusy&&(swB?swB.plant&&swB.plant!==pl:swBy[pl])){const ym0=swB?.ym;if(swB)swBy[swB.plant]=swB;swB=swBy[pl]||null;delete swBy[pl];$('swNameB').textContent=swB?.label||SW_NAMEB0;if(!swB&&swG){swGen(ym0);return}}if(swMoved&&!swGenBusy&&!swB&&swG){swGen();return}{const b=$('swDelG');b.disabled=!swG||!swB||swGenBusy;b.textContent=(swB?`${+swB.ym.slice(5)}월 `:'')+(swIsDh(pl)?'대한전선 가치업 지우기 (출하반·포장반)':'가치업 지우기')}}if(!swG&&!swDelBusy&&!swGOff[swPlantNow()]&&gcuAuto('sw'))return;show($('swBody'),!!swB);if(!swB)return;
  swRes=swCompute();if(!swB.dh&&((swPref().pdfRepick||{})[swB.plant+'|'+swB.ym]||[]).length)swpCompare(swRes);const R=swRes,W='일월화수목금토',p=swPref();
  $('swMonth').value=swB.ym;
  const filled=R.emps.reduce((a,t)=>a+Object.keys(t.days).length,0);
  $('swSum').innerHTML=`<div><span>파일</span><b>${swB.dh?`대한전선 ${DH_TEAM[swB.plant]||''}`:swB.plant?`삼우 ${swB.plant}공장`:'삼우'}</b><small style="color:#64748b">${esc(swB.file)}</small></div><div><span>근태표 사람</span><b>${R.emps.length}명</b></div><div><span>가치업</span><b>${swG?swG.size+'명':'<em>아직 안 넣음</em>'}</b></div><div><span>채운 날</span><b>${filled}</b></div><div><span>${swB.dh?'기록 없는 날 (안 고른 것)':'「?」 빠진 날'}</span><b class="${R.q.filter(x=>!x.pick).length?'ng':'ok'}">${swB.dh?R.q.filter(x=>!x.pick).length+'/'+R.q.length:R.q.length}</b></div>${swB.dh?'':`<div><span>0.5 지운 날</span><b>${R.halfs.length}</b></div>`}${R.diffs.length?`<div><span>파일과 다른 날 (고를 것)</span><b class="${R.diffs.some(x=>!x.pick)?'ng':'ok'}">${R.diffs.filter(x=>!x.pick).length}</b></div>`:''}`;
  const holIn=[...R.hol].filter(d=>d.startsWith(swB.ym)).sort();
  $('swOpts').innerHTML=`<span class="py-hol">공휴일: ${holIn.length?holIn.map(d=>`<b>${+d.slice(8)}일(${W[new Date(d+'T00:00:00').getDay()]})</b>`).join(' '):'없음'} <button type="button" class="ghost sm" id="swHolEdit">공휴일 고치기</button></span>
   ${swB.dh?'':`<label title="주간 8:00 · 슬리터 7:00(기본 8시간) · 야간 20:00 전에 찍은 시간은 근무로 안 셈"><input type="checkbox" id="swFromStart"${p.fromStart!==false?' checked':''}> 정해진 출근시간 전 일찍 온 시간은 빼기</label>`}`;
  const warns=[...R.warn];if(swB.gen){const no=swB.genPeople.filter(x=>!x.emp);if(no.length)warns.push(`ERP 직원 목록에 없어 입사일·성별을 비운 사람: ${no.map(x=>x.name).join(', ')}`);{const nw=swB.genPeople.filter(x=>!x.wage);if(nw.length)warns.push(`시급을 못 찾은 사람(ERP 직원 시급·가치업 시급 둘 다 없음, 청구내역서 시급 칸이 비어 있음): ${nw.map(x=>x.name).join(', ')}`)}{const dd=swB.genPeople.filter(x=>swDeptDiff(x.prevDept,x.erpDept));if(dd.length)warns.push(`부서가 다름(지난달 청구 부서로 넣음, ERP는 안 바꿈): ${dd.map(x=>`${x.name}(지난달 청구 ${x.prevDept} / ERP ${x.erpDept})`).join(', ')}`)}if(swB.genOver.length)warns.push(`틀 자리(${swB.dh?swB.sheets.length*10:SW_TPL_ROWS[swB.plant]}명)가 모자라 빠진 사람: ${swB.genOver.map(x=>x.name).join(', ')}`);}
  /* v160: 노란 상자엔 틀리거나 확인할 것만. 정상 처리한 것(공유달력에서 가져와 넣은 것 등)은 「자세히 보기」로 접음 (사용자 12-02) */
  const SW_OKRE=/^(공유달력에서 가져온 것|공유달력 결근 → 무급으로 넣은 날|공유달력 지각·조퇴 시간으로 넣은 날)/,wBad=warns.filter(w=>!SW_OKRE.test(w)),wOk=warns.filter(w=>SW_OKRE.test(w));
  if(!R.skipped.length&&R.other.length)wOk.push(`가치업 파일의 다른 ${swB.dh?'반(·사무)':'공장'} ${R.other.length}명은 뺐습니다.`);
  $('swWarn').innerHTML=(swB.dh?'':dgHistHtml(swB.plant||swPlantNow(),swB.ym))+(wBad.length?`<div class="py-pair">${wBad.map(swWarnHtml).join('')}</div>`:'')+(wOk.length?`<details class="sw-okd"><summary>정상으로 넣은 것 자세히 보기 (${wOk.length}가지)</summary><div>${wOk.map(swWarnHtml).join('')}</div></details>`:'')+
    (R.skipped.length?`<div class="py-pair"><b>건너뛴 가치업 시트 ${R.skipped.length}개</b> (근태표에 같은 이름 없음) ${R.skipped.map(g=>`<span class="py-extra" title="${esc(g.src)}">${esc(g.name||g.src)}</span>`).join(' · ')}${R.other.length?` <small style="color:#64748b">· 다른 공장 ${R.other.length}명은 뺐습니다</small>`:''}</div>`:'')+
    (swG&&R.noG.length?`<div class="py-pair"><b>가치업 기록을 못 찾은 사람</b> ${R.noG.map(t=>`<label>${esc(t.e.name)} <small>(${esc(t.s.name)})</small> → <select data-swpair="${esc(swB.plant+'|'+t.s.name+'|'+t.e.name)}"><option value="">(가치업에 없음)</option>${R.skipped.concat(R.other).map(g=>`<option value="${esc(g.key)}">${esc(g.name||g.src)}${R.other.includes(g)?' (다른 공장)':''}</option>`).join('')}</select></label>`).join(' ')}</div>`:'')+
    (Object.keys(p.pair||{}).some(k=>k.startsWith(swB.plant+'|'))?`<p class="py-help">이름 짝: ${Object.entries(p.pair).filter(([k,v])=>k.startsWith(swB.plant+'|')&&swG?.has(v)).map(([k,v])=>`${esc(k.split('|')[2])} ← ${esc(swG.get(v).name)}`).join(', ')||'-'} <button type="button" class="ghost sm" id="swPairReset">짝 풀기</button></p>`:'');
  if(!swG){$('swOut').innerHTML='<div class="ml-msg">② 가치업 근무기록을 넣으면 근태표를 채웁니다.</div>';return}
  const open=R.diffs.filter(x=>!x.pick).length;
  $('swTabs').innerHTML=`<button type="button" data-swtab="grid" class="${swTab==='grid'?'on':''}">근태표 보기</button>${swB.gen&&!swB.dh?`<button type="button" data-swtab="set" class="${swTab==='set'?'on':''}">사람별 수당</button>`:''}${R.diffs.length||swTab==='list'?`<button type="button" data-swtab="list" class="${swTab==='list'?'on':''}">파일과 다른 날 <b class="${open?'ng':'ok'}">${R.diffs.length?open+'/'+R.diffs.length:'0'}</b></button>`:''}<button type="button" data-swtab="q" class="${swTab==='q'?'on':''}">${swB.dh?'기록 없는 날':'「?」 빠진 날'} <b class="${R.q.filter(x=>!x.pick).length?'ng':'ok'}">${swB.dh?R.q.filter(x=>!x.pick).length+'/'+R.q.length:R.q.length}</b></button>${swB.dh?'':(()=>{const C=swpCompare(R),o=C?C.rows.filter(x=>!x.pick).length:0;return`<button type="button" data-swtab="pdf" class="${swTab==='pdf'?'on':''}">삼우 PDF 비교${C?` <b class="${o?'ng':'ok'}">${o}/${C.rows.length}</b>`:''}</button>`})()}${swB.dh?'':[['slip','공제·명세서'],['bill','도급비/청구내역서']].map(([t,l])=>`<button type="button" data-swtab="${t}" class="${swTab===t?'on':''}">${l}</button>`).join('')}`;
  const io=x=>x?`${x.rec.i.toTimeString().slice(0,5)}~${x.rec.o.toTimeString().slice(0,5)}`:'',lab=L=>`${esc(L.a)}${L.n.length?' '+L.n.join(' '):''}`||'(빈칸)';
  if(swTab==='set'&&swB.dh)swTab='grid';if(swTab==='set'&&swB.gen){const P=swB.genPeople;
    $('swOut').innerHTML=`<p class="py-help">청구내역서 수당 규칙 (5~10월 파일에서 찾음): <b>기숙사비</b> 10만÷만근시간×근무시간 (만근시간=(그 달 날수−토요일 수)×8, 예 2월 192·7월 216·보통 208), 그 달 퇴사는 없음. <b>설·추석 상여</b> 한국인·입사 3개월 이상 시급×209×45%·35% (2공장 설·추석상여 칸, 1공장 성과수당 칸). <b>만근수당</b> 한국인은 시급×209÷12 매달, 외국인은 결근·무급 없을 때 시급×8 (그 달 입사·퇴사는 없음). 나이프·우수수당·직책시급은 사람마다 정해진 금액이라 여기 적어 두면 다음 달에도 그대로 씁니다 (이 기기에 저장).</p>
     <div class="py-bar"><label class="ghost sm sw-imp">지난달 삼우 파일에서 가져오기<input type="file" id="swImp" accept=".xlsx,.xlsm" class="hidden"></label></div>
     <div class="py-wrap"><table class="py-list sw-set"><thead><tr><th>이름</th><th>한국인<br><small>(안분상여)</small></th><th>기숙사</th><th>나이프수당</th><th>우수·성과수당</th><th>직책시급</th><th>피복비 안 뗌<br><small>(도급직, 짧게 일하기로 약속)</small></th></tr></thead><tbody>${P.map(x=>`<tr><td><b>${esc(x.name)}</b><small>${esc(x.dept)}${x.set?'':' · 처음'}</small>${swDeptDiff(x.prevDept,x.erpDept)?`<small class="sw-ddiff">ERP 부서 ${esc(x.erpDept)} · 다름</small>`:''}</td>
       <td><input type="checkbox" data-sws="${esc(x.name)}" data-k="kor"${x.kor?' checked':''}></td><td><input type="checkbox" data-sws="${esc(x.name)}" data-k="dorm"${x.dorm?' checked':''}></td>
       ${['aa','ac','h'].map(k=>`<td><input type="number" step="100" min="0" data-sws="${esc(x.name)}" data-k="${k}" value="${x[k]||''}"></td>`).join('')}<td><input type="checkbox" data-sws="${esc(x.name)}" data-k="nofb"${(((swPref().set||{})[swB.plant]||{})[swNorm(x.name)]||{}).nofb?' checked':''}></td></tr>`).join('')}</tbody></table></div>`;return}
  if(swTab==='half')swTab='grid';if(false){const FN=['','잔업','특근','특근잔업','야간'];
    $('swOut').innerHTML=R.halfs.length?`<p class="py-help">계산이 0.5시간만 나와서 매크로처럼 <b>지운</b> 칸입니다 (30분 일찍 오거나 늦게 찍은 경우가 많음). 그대로 두면 지운 채로 받고, 「0.5 넣기」를 누르면 그 칸에 0.5를 넣습니다.</p><div class="py-bar"><span>${R.halfs.length}건 · 0.5 넣기 ${R.halfs.filter(x=>x.pick==='k').length}건</span><button type="button" class="ghost sm" id="swHalfClear">모두 지우기로</button></div>
     <div class="py-wrap"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>가치업 출퇴근</th><th>항목</th><th>고르기</th></tr></thead><tbody>${R.halfs.map(x=>{const t=x.t,d=x.d,w=new Date(R.Y,R.M-1,d).getDay(),g=t.days[d];
       return`<tr class="${x.pick==='k'?'done':''}"><td>${R.M}/${d}(${W[w]})</td><td><b>${esc(t.e.name)}</b><small>${esc(t.s.name)}</small></td><td>${g?io(g):''}</td><td>${FN[x.i]} 0.5</td>
       <td class="py-pick"><button type="button" class="${x.pick!=='k'?'on':''}" data-swp="${esc(x.key)}" data-v="">지우기</button><button type="button" class="${x.pick==='k'?'on':''}" data-swp="${esc(x.key)}" data-v="k">0.5 넣기</button></td></tr>`}).join('')}</tbody></table></div>`:'<div class="ml-msg">0.5시간이라 지운 칸이 없습니다.</div>';return}
  if(swsIsTab(swTab)&&swB.dh)swTab='grid';if(swsIsTab(swTab)){swsTab();return}if(swTab==='pdf'&&swB.dh)swTab='grid';if(swTab==='pdf'){$('swOut').innerHTML=swpTab(R);return}
  if(swTab==='list'){
    $('swOut').innerHTML=R.diffs.length?`<p class="py-help">올린 파일에 이미 적힌 날 중 가치업 계산과 다른 날입니다. 고르지 않으면 <b>파일대로</b> 둡니다. 「기록대로」를 누르면 가치업 계산값으로 바꿉니다.</p><div class="py-bar"><span>다른 날 ${R.diffs.length}건 · 안 고른 것 ${open}건</span><button type="button" class="ghost sm" id="swAllG">남은 것 모두 기록대로</button><button type="button" class="ghost sm" id="swAllClear">고른 것 모두 풀기</button></div>
     <div class="py-wrap"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>가치업 출퇴근</th><th>파일 값</th><th>가치업 계산</th><th>고르기</th></tr></thead><tbody>${R.diffs.map(x=>{const t=x.t,d=x.d,w=new Date(R.Y,R.M-1,d).getDay(),g=t.days[d];
       return`<tr class="${x.pick?'done':''}"><td>${R.M}/${d}(${W[w]})</td><td><b>${esc(t.e.name)}</b><small>${esc(t.s.name)}</small></td><td>${g?io(g):'<span class="ng">기록 없음</span>'}</td><td>${lab(swCellLabel(t,d,t.e.v))}</td><td class="ng">${lab(swCellLabel(t,d,t.v))}</td>
       <td class="py-pick"><button type="button" class="${x.pick==='g'?'on':''}" data-swp="${esc(x.key)}" data-v="g">기록대로</button><button type="button" class="${x.pick==='f'?'on':''}" data-swp="${esc(x.key)}" data-v="f">파일대로</button></td></tr>`}).join('')}</tbody></table></div>`:'<div class="ml-msg">올린 파일에 적힌 값과 가치업 계산이 다른 날이 없습니다.</div>';return}
  if(swTab==='q'&&swB.dh){const OPT=[['주','주 (잔업 1)'],['반차','반차 (주)'],['유급','유급'],['무급','무급'],['결근','결근']],left=R.q.filter(x=>!x.pick).length;
    $('swOut').innerHTML=R.q.length?`<p class="py-help">평일인데 가치업에 출퇴근이 안 찍힌 날입니다. 그날 어떻게 넣을지 골라 주세요. 안 고른 날은 엑셀에 「?」로 들어갑니다. 고르면 일요일 주휴도 다시 계산합니다. 공유달력에 연차·결근이 있으면 그걸 먼저 씁니다.</p><div class="py-bar"><span>${R.q.length}건 · 안 고른 것 ${left}건</span></div>
     <div class="py-wrap"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>고르기</th></tr></thead><tbody>${R.q.map(x=>{const w=new Date(R.Y,R.M-1,x.d).getDay();return`<tr class="${x.pick?'done':''}"><td>${R.M}/${x.d}(${W[w]})</td><td><b>${esc(x.t.e.name)}</b><small>${esc(x.t.e.dept)}${x.t.g?'':' · 가치업 없음'}</small></td>
       <td class="py-pick">${OPT.map(([v,l])=>`<button type="button" class="${x.pick===v?'on':''}" data-swp="${esc(x.key)}" data-v="${v}">${l}</button>`).join('')}</td></tr>`}).join('')}</tbody></table></div>`:'<div class="ml-msg">출퇴근이 안 찍힌 평일이 없습니다.</div>';return}
  if(swTab==='q'){
    $('swOut').innerHTML=R.q.length?`<p class="py-help">${swB.dh?'평일인데 가치업에 출퇴근이 안 찍힌 날입니다. 대한전선 파일처럼 <b>주 + 잔업 1</b>로 넣었습니다. 쉬었으면 공유달력에 연차·결근으로 적거나 엑셀에서 고쳐 주세요.':'평일인데 가치업 기록도, 파일에 적힌 것도 없어 「?」를 넣은 날입니다 (매크로와 같음). 엑셀에서 결근·무급·유급 등으로 고쳐 주세요.'}</p><div class="py-wrap"><table class="py-list"><thead><tr><th>이름</th><th>날짜</th></tr></thead><tbody>${(()=>{const m=new Map();R.q.forEach(({t,d})=>{const k=t.s.name+'|'+t.e.name;if(!m.has(k))m.set(k,{t,ds:[]});m.get(k).ds.push(d)});return[...m.values()].map(o=>`<tr><td><b>${esc(o.t.e.name)}</b><small>${esc(o.t.s.name)}${o.t.g?'':' · 가치업 없음'}</small></td><td>${o.ds.map(d=>`${R.M}/${d}(${W[new Date(R.Y,R.M-1,d).getDay()]})`).join(', ')}</td></tr>`).join('')})()}</tbody></table></div>`:'<div class="ml-msg">「?」 빠진 날이 없습니다.</div>';return}
  const head=Array.from({length:R.last},(_,i)=>i+1).map(d=>{const w=new Date(R.Y,R.M-1,d).getDay(),h=R.hol.has(`${swB.ym}-${String(d).padStart(2,'0')}`);return`<th class="${w===0||h?'sun':w===6?'sat':''}">${d}<small>${W[w]}</small></th>`}).join('');
  let lastSheet='';
  $('swOut').innerHTML=`<p class="py-help">칸 위 = 출근 줄(주·야·유급·주휴·?), 아래 = 잔(잔업)·특(특근)·특잔(특근잔업)·야(야간)·지(지각·조퇴). 받을 엑셀에 들어갈 값입니다. <span class="py-k pk">초록</span> 가치업 기록으로 채운 날 · <span class="py-k hf">점선</span> 0.5 지운 칸(누르면 목록)${R.diffs.length?' · <span class="py-k ng">빨강</span> 파일과 달라서 고를 날':''} · <span class="py-k sq">?</span> 빠진 날. 칸에 마우스를 올리면 출퇴근 시간이 보입니다.</p>
   <div class="py-wrap"><table class="py-grid sw-grid"><thead><tr><th class="nm">이름</th>${head}<th>?</th></tr></thead><tbody>${R.emps.map(t=>{let sep='';if(t.s.name!==lastSheet){lastSheet=t.s.name;sep=`<tr class="sw-sh"><td class="nm" colspan="${R.last+2}">${esc(t.s.name)}</td></tr>`}
     const hd=new Map();R.halfs.filter(x=>x.t===t).forEach(x=>hd.set(x.d,x));let nq=0;const tds=Array.from({length:R.last},(_,i)=>i+1).map(d=>{if(!t.s.cols.has(d))return'<td class="e"></td>';const L=swCellLabel(t,d),x=t.days[d],df=t.diff[d];if(L.a==='?')nq++;
       const tip=[x?`가치업 ${io(x)} · 체류 ${x.o.tot}시간`:'',df?`파일: ${lab(swCellLabel(t,d,t.e.v))} / 계산: ${lab(swCellLabel(t,d,t.v))}`:'',hd.has(d)?(hd.get(d).pick==='k'?'0.5 넣음':'0.5 지움 (누르면 목록)'):''].filter(Boolean).join('\n');
       const cls=(df?(df.pick==='g'?'pk':df.pick==='f'?'pf':'ng'):L.a==='?'?'sq':x?'pk':'')+(hd.has(d)?' hf':'');
       return`<td class="${cls}"${df?' data-swgo="1"':hd.has(d)?' data-swgo="half"':''}${tip?` title="${esc(tip)}"`:''}>${esc(L.a)}${L.n.length?`<i>${L.n.join(' ')}</i>`:''}</td>`}).join('');
     return sep+`<tr><td class="nm">${esc(t.e.name)}<small>${esc(t.e.dept)}${t.e.retire?' · 퇴사 '+esc(t.e.retire.slice(5).replace('-','/')):''}</small>${t.g?'':' <small class="ng">가치업 없음</small>'}</td>${tds}<td class="cnt ${nq?'ng':'ok'}">${nq||'✓'}</td></tr>`}).join('')}</tbody></table></div>`}
// v141: ①칸에 삼우 스캔 PDF를 올려도 됨 → 「삼우 PDF 비교」로 (근태표가 아직 없으면 가치업으로 만든 뒤 읽음)
let swpPending=null;
async function swLoadBookUi(f){if(!f)return;if(/\.pdf$/i.test(f.name)||f.type==='application/pdf'){const pl=swPlantNow();if(swIsDh(pl)){swMsg('대한전선은 PDF 비교가 없습니다. 근태내역서 엑셀을 올려 주세요.',true);return}swTab='pdf';if(swB&&!swGenBusy){swpUpload(f);return}swpPending=f;if(swG){swMsg('근태표를 만든 뒤 삼우 PDF를 읽습니다…');swGen()}else swMsg('삼우 PDF를 받았습니다. ② 가치업 근무기록을 넣으면 근태표를 만든 뒤 바로 PDF와 맞춰 봅니다.');return}swMsg('삼우 파일을 읽는 중…');try{const old=swB;swB=await swLoadBook(f);if(old&&old.plant&&old.plant!==swB.plant)swBy[old.plant]=old;if(swB.dh&&currentTab==='대한근태'&&(swB.plant==='c'||swB.plant==='p')){dhTeamSel=swB.plant;try{localStorage.setItem('erp_dh_team',dhTeamSel)}catch(e){}}swB.label=`✓ ${f.name} · ${swB.sheets.reduce((a,s)=>a+s.emps.filter(e=>e.name).length,0)}명`;$('swNameB').textContent=swB.label;swMsg('');{const tb=(swB.dh?'대한근태':'삼우근태')+swB.plant;if(swB.plant&&swB.plant!==swPlantNow()&&$('tabs').querySelector(`button[data-site="${tb}"]`)&&!$('tabs').querySelector(`button[data-site="${tb}"]`).classList.contains('hidden')){goTab(tb);return}}}catch(e){swMsg(e.message||String(e),true)}renderSwView()}
/* v272: 세원(v271)과 똑같이 — 가치업 지우기, 다시 넣을 때 다른 날 고르기, 저절로 덮어쓰기 막기 (사용자 12-29 「똑같이고치고 배포해」)
   전에는 삼우1·2공장·출하반·포장반이 가치업 하나(swG)를 같이 써서, 한 화면에서 저장된 달을 불러오면 다른 화면 자동저장에 그 가치업이 들어갈 수 있었음 → 화면(plant)마다 따로 둠.
   아직 가치업이 없는 화면에 들어가면 전처럼 지금 가치업을 같이 씀. swGs = 다른 화면 것, swGP = 지금 swG가 어느 화면 것인지, swGOff = 가치업을 지운 화면 */
const swGs={},swGOff={};let swGP=null,swAskYm='',swAutoG=null; // swAutoG = 저절로 넣은 가치업
const SW_PLS=['1','2','c','p'];
function swGUse(pl){if(swGP===pl)return false;const nm=$('swNameG');if(swGP)swGs[swGP]={g:swG,name:nm.textContent};
  const n=swGs[pl]?.g?swGs[pl]:swGOff[pl]?null:swG?{g:swG,name:nm.textContent}:Object.values(swGs).find(x=>x.g)||null;swG=n?.g||null;nm.textContent=n?.name||PY_NAMEG0;swGP=pl;delete swGs[pl];return true}
function swGOf(pl){return swGP===pl?swG:swGs[pl]?.g||null}
function swGPut(pl,g,name){if(swGP===pl){swG=g;$('swNameG').textContent=name}else swGs[pl]={g,name}}
const swPairPls=pl=>swIsDh(pl)?['c','p']:[pl],swSiteOf=P=>swIsDh(P)?`대한전선 ${DH_TEAM[P]}`:`삼우${P}공장`;
/* 이 기기에 모아 둔 파일 중 이 화면에서 지운 것 (다른 회사 화면은 계속 씀) */
const gcuSig=f=>`${f.name}|${f.size}|${f.lastModified}`;
function gcuOffGet(){try{return JSON.parse(localStorage.getItem('erp_gcu_off')||'{}')}catch{return{}}}
function gcuOffSet(o){try{localStorage.setItem('erp_gcu_off',JSON.stringify(o))}catch{}}
async function gcuOffAdd(pls,except=[]){await gcuLoad();const o=gcuOffGet(),x=new Set(except.map(gcuSig)),L=(GCU.files||[]).map(gcuSig).filter(k=>!x.has(k));pls.forEach(p=>o[p]=L);gcuOffSet(o)}
function gcuOffDel(pls,files){const o=gcuOffGet(),x=new Set(files.map(gcuSig));pls.forEach(p=>{if(o[p])o[p]=o[p].filter(k=>!x.has(k))});gcuOffSet(o)}
const swGCo=g=>dhTeamOf(g)||dhSheet(g.src)?'dh':swGPlant(g);
/* 같은 사람이 시트 이름만 다르게(부서 등) 다시 나온 경우 예전 이름표로 맞춤 (v120 규칙과 같음) */
function swGAlign(old,neu){const m=new Map(),pl=g=>(String(g.src||'').match(/삼우\s*([12])\s*공장/)||[])[1]||'';
  neu.forEach((g,k)=>{const o=old.has(k)?old.get(k):[...old.values()].find(x=>swNorm(x.name)===swNorm(g.name)&&pl(x)===pl(g)),key=o?o.key:k,t=m.get(key);if(t)g.recs.forEach((v,d)=>t.recs.set(d,v));else m.set(key,{...g,key,recs:new Map(g.recs)})});return m}
function swGCompare(old,neu){const ds=[],cos=new Set();neu.forEach(g=>{cos.add(swGCo(g));g.recs.forEach((v,d)=>ds.push(d))});ds.sort();const a=ds[0],b=ds[ds.length-1],diff=[],gone=[];let add=0;
  neu.forEach((g,k)=>{const o=old.get(k);g.recs.forEach((v,d)=>{const w=o?.recs.get(d);if(!w)add++;else if(pyIoKey(w)!==pyIoKey(v))diff.push({k,nm:g.name,d,o:w,n:v})})});
  old.forEach((g,k)=>{if(!cos.has(swGCo(g)))return;const n=neu.get(k);g.recs.forEach((v,d)=>{if(d>=a&&d<=b&&!n?.recs.has(d))gone.push({k,nm:g.name,d,o:v})})});
  const by=(x,y)=>x.d.localeCompare(y.d)||x.nm.localeCompare(y.nm);return{diff:diff.sort(by),gone:gone.sort(by),add,a,b}}
function swGMerge(old,neu,c,ch){const m=new Map(),keep=ch?.keep||new Set(),gone=new Set(ch?.drop?c.gone.map(x=>x.k+'|'+x.d):[]);
  old.forEach((g,k)=>{const recs=new Map();g.recs.forEach((v,d)=>{if(!gone.has(k+'|'+d))recs.set(d,v)});if(recs.size||neu.has(k))m.set(k,{...g,recs})});
  neu.forEach((g,k)=>{const o=m.get(k);if(!o){m.set(k,g);return}if(!o.dept&&g.dept)o.dept=g.dept;if(g.wage)o.wage=g.wage;g.recs.forEach((v,d)=>{if(!keep.has(k+'|'+d))o.recs.set(d,v)})});return m}
async function swLoadGUi(files,shared,pl0){files=[...(files||[])];if(!files.length)return;const pl=pl0||swPlantNow(),from=swIsDh(pl)?'대한전선':`삼우${pl}공장`;let after='';swMsg('가치업 기록을 읽는 중…');
  try{const all=files;files=await gcuPick(files,'sw');if(!files.length){if(!shared)await gcuAdd(all,from,'sw'+pl);throw new Error(`넣은 가치업 파일(${all.map(f=>f.name).join(', ')})은 세원 파일입니다. 세원 화면에 들어가면 자동으로 씁니다.`)}
    let neu=new Map(),n=0;for(const f of files)n+=await swLoadG([f],neu);if(!n)throw new Error('가치업 근무기록 모양이 아닙니다. (A 날짜 · D 출근 · E 퇴근, 3줄부터)');
    const old=swGOf(pl);
    if(shared){if(old||swGOff[pl]){swMsg('');renderSwView();return}swAutoG=neu;swGPut(pl,neu,gcuLabel(files,neu.size))}
    else{let c=null,ch=null;if(old){neu=swGAlign(old,neu);c=swGCompare(old,neu)}
      if(c&&(c.diff.length||c.gone.length)){swMsg('');ch=await pyGAsk(c);if(!ch){const o=all.filter(f=>!files.includes(f));if(o.length)await gcuAdd(o,from,'sw'+pl);swMsg('새로 고른 가치업은 넣지 않았습니다. 예전 것 그대로입니다.');renderSwView();return}}
      const g=old?swGMerge(old,neu,c,ch):neu,name=`✓ ${files.map(f=>f.name).join(', ')} · ${g.size}명`+gcuOther(all,files),pr=swPairPls(pl),left=[];
      SW_PLS.forEach(q=>{if(q===pl)return;const w=swGs[q]?.g;if(pr.includes(q)&&swGOff[q]){swGOff[q]=false;delete swGs[q];return}
        if(w&&w===old){swGPut(q,g,name);if(swBy[q]?.gen)delete swBy[q]}else if(w&&[...neu.values()].some(x=>swGOk(x,q)))left.push(swSiteOf(q))});
      swGPut(pl,g,name);swGOff[pl]=false;if(ch?.drop)await gcuOffAdd(pr,files);gcuOffDel(pr,files);await gcuAdd(all,from,'sw'+pl);
      if(left.length)after=`${left.join('·')} 화면에는 따로 저장된 가치업이 있어 그대로 두었습니다. 바꾸려면 그 화면에서도 파일을 넣어 주세요.`}
    swMsg('')}
  catch(e){swMsg(e.message||String(e),true)}
  if(swGP===pl&&swG&&(!swB||swB.gen)){const ym=swB?.gen?swB.ym:swAskYm&&[...swG.values()].some(g=>swGOk(g,pl)&&[...g.recs.keys()].some(d=>d.startsWith(swAskYm+'-')))?swAskYm:'';swAskYm='';await swGen(ym)}else renderSwView();
  if(after)swMsg(after)}
/* 가치업 지우기: 이 화면(대한전선은 출하반·포장반 같이)의 가치업과 그 달 중간저장본의 가치업(g)만. 고른 것·수당·PDF에서 읽은 값·공제 등 pref와 올린 파일은 그대로 */
let swDelBusy=false,swSaving=null;
async function swDelG(){if(swDelBusy||swBusy||swGenBusy||!swG||!swB)return;const pl=swPlantNow();if(swGP!==pl||swB.plant&&swB.plant!==pl)return;const pls=swPairPls(pl),ym=swB.ym,M=+ym.slice(5),co=swIsDh(pl)?'대한전선(출하반·포장반)':swSiteOf(pl);
  swDelBusy=true;clearTimeout(AUTO.t.sw);
  try{if(swSaving)await swSaving.catch(()=>{});const {data,error}=await sb.from('erp_pay_months').select('site,data').in('site',pls.map(swSiteOf)).eq('ym',ym);if(error)throw error;const rows=(data||[]).filter(x=>x.data?.g);
    if(!confirm(`${co} ${M}월 가치업 자료를 지울까요?${rows.length?`\n중간저장된 ${M}월 가치업도 같이 지워집니다 (${rows.map(x=>x.site).join(', ')}).`:''}\n\n${swIsDh(pl)?'':'삼우 PDF에서 읽은 값, '}골라 둔 것, 직접 넣은 값, 다른 달, 다른 회사는 그대로 둡니다.\n지운 가치업은 되돌릴 수 없어 파일을 다시 넣어야 합니다.`))return;
    swMsg('가치업을 지우는 중…');
    for(const x of rows){const at=new Date().toISOString(),key=x.site+'|'+ym,u=await sb.from('erp_pay_months').update({data:{...x.data,g:null,nameG:'',gDel:true},saved_by:myAccount?.name||null,saved_at:at}).eq('site',x.site).eq('ym',ym).select('ym');if(u.error)throw u.error;if(!u.data?.length)throw new Error('저장본을 고칠 권한이 없습니다');if(AUTO.own.has(key))AUTO.at[key]=at}
    await gcuOffAdd(pls);pls.forEach(q=>{swGPut(q,null,PY_NAMEG0);swGOff[q]=true;if(swBy[q]?.gen)delete swBy[q]});if(swB?.gen){swB=null;$('swNameB').textContent=SW_NAMEB0}
    /* 저장본을 아직 안 불러온 화면이면 저장본의 고른 것·직접 넣은 값을 불러옴 → 새 가치업을 넣으면 이어서 자동저장 */const k0=swSiteOf(pl)+'|'+ym;if(!swB&&rows.some(x=>x.site===swSiteOf(pl))&&!AUTO.own.has(k0)){$('swSaved').value=ym;if($('swSaved').value===ym)await swLoadMonth(true)}
    swAskYm=ym;swSaved=null;swMsg(`✓ ${co} ${M}월 가치업 자료를 지웠습니다. 새 가치업 파일을 넣어 주세요.`)}
  catch(e){swMsg('가치업을 지우지 못했습니다: '+(e.message||e),true)}finally{swDelBusy=false;renderSwView()}}
$('swDelG').onclick=swDelG;
$('swFileB').onchange=e=>{swLoadBookUi(e.target.files[0]);e.target.value=''};
$('swFileG').onchange=e=>{swLoadGUi(e.target.files);e.target.value=''};
['swDropB','swDropG'].forEach(id=>{const el=$(id);el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('over')});el.addEventListener('dragleave',()=>el.classList.remove('over'));el.addEventListener('drop',e=>{e.preventDefault();e.stopPropagation();el.classList.remove('over');const fs=[...e.dataTransfer.files],pdf=fs.find(f=>/\.pdf$/i.test(f.name));pdf?swLoadBookUi(pdf):id==='swDropB'?swLoadBookUi(fs[0]):swLoadGUi(e.dataTransfer.files)})});
['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(isSwTab()&&e.dataTransfer?.types?.includes('Files'))e.preventDefault()}));
$('swView').addEventListener('click',async e=>{const go=e.target.closest('td[data-swgo]');if(go){swTab=go.dataset.swgo==='half'?'half':'list';renderSwView();return}const t=e.target.closest('button');if(!t)return;
  if(t.dataset.swtab){swTab=t.dataset.swtab;renderSwView();return}
  if(t.dataset.dht){if(swGenBusy||swBusy)return;dhTeamSel=t.dataset.dht;try{localStorage.setItem('erp_dh_team',dhTeamSel)}catch(e){}renderSwView();return}
  if(t.id==='swDg'){if(swBusy)return;swBusy=true;t.disabled=true;const old=t.textContent;t.textContent='만드는 중…';try{const r=await dgExcel();if(r)swMsg(`도급직 급여 ${r.n}명을 만들었습니다.`+(r.warn.length?' '+r.warn.join(' / '):''))}catch(err){alert('도급직 급여 만들기 실패: '+(err.message||err))}finally{swBusy=false;t.disabled=false;t.textContent=old}return}
  if(t.id==='swX2'){if(swBusy||swGenBusy)return;swBusy=true;t.disabled=true;const old=t.textContent;t.textContent='만드는 중…';try{await dhExportBoth()}catch(err){alert('엑셀 만들기 실패: '+(err.message||err))}finally{swBusy=false;t.disabled=false;t.textContent=old;renderSwView()}return}
  if(t.dataset.swp){const p=swPref();p.dec=p.dec||{};if(!t.dataset.v||p.dec[t.dataset.swp]===t.dataset.v)delete p.dec[t.dataset.swp];else p.dec[t.dataset.swp]=t.dataset.v;swSavePref(p);renderSwView();return}
  if(t.id==='swPairReset'){const p=swPref();Object.keys(p.pair||{}).forEach(k=>{if(k.startsWith(swB.plant+'|'))delete p.pair[k]});swSavePref(p);renderSwView();return}
  if(t.id==='swAllG'){const p=swPref();p.dec=p.dec||{};swRes.diffs.forEach(x=>{if(!x.pick)p.dec[x.key]='g'});swSavePref(p);renderSwView();return}
  if(t.id==='swHalfClear'){const p=swPref();p.dec=p.dec||{};swRes.halfs.forEach(x=>delete p.dec[x.key]);swSavePref(p);renderSwView();return}
  if(t.id==='swAllClear'){const p=swPref();p.dec=p.dec||{};swRes.diffs.forEach(x=>delete p.dec[x.key]);swSavePref(p);renderSwView();return}
  if(t.id==='swHolEdit'){const p=swPref(),cur=[...swHolSet()].sort();const v=prompt(`${+swB.ym.slice(5)}월 공휴일 날짜 (쉼표로 구분, 예 3, 5, 9)`,cur.map(d=>+d.slice(8)).join(', '));if(v==null)return;
    const ds=[...new Set((v.match(/\d{1,2}/g)||[]).map(Number).filter(d=>d>=1&&d<=31))].sort((a,b)=>a-b).map(d=>`${swB.ym}-${String(d).padStart(2,'0')}`);p.hol=p.hol||{};p.hol[swHolKey()]=ds;swSavePref(p);if(swB.gen)swGen(swB.ym);else renderSwView()}
  else if(t.id==='swX'){if(swBusy)return;swBusy=true;t.disabled=true;const old=t.textContent;t.textContent='만드는 중…';try{await swExport()}catch(err){alert('엑셀 만들기 실패: '+(err.message||err))}finally{swBusy=false;t.disabled=false;t.textContent=old}}});
$('swView').addEventListener('change',async e=>{const t=e.target;const p=swPref();
  if(t.id==='swDgImp'&&t.files[0]){const fs=[...t.files],out=[];try{for(const f of fs){const r=await dgImport(f,swB?.plant||swPlantNow());out.push(r.ym?`${+r.ym.slice(5)}월 ${r.n}명${r.newest?' (시급·부서·메모도)':' (퇴직금용 금액만)'}`:`${r.n}명`)}swMsg(`도급직 파일에서 가져옴: ${out.join(', ')}`);renderSwView()}catch(err){swMsg(err.message||String(err),true)}t.value='';return}
  if(t.dataset.sws!==undefined&&swB?.gen){p.set=p.set||{};const P=p.set[swB.plant]=p.set[swB.plant]||{},k=swNorm(t.dataset.sws),o=P[k]=P[k]||{};o[t.dataset.k]=t.type==='checkbox'?t.checked:(+t.value||0);swSavePref(p);swGen(swB.ym);return}
  if(t.id==='swImp'&&t.files[0]&&swB?.gen){try{const n=await swImportSet(t.files[0],swB.plant);swMsg(`지난달 파일에서 ${n}명 수당을 가져왔습니다.`);swGen(swB.ym)}catch(err){swMsg(err.message||String(err),true)}t.value='';return}if(t.dataset.swpair!==undefined){p.pair=p.pair||{};if(t.value)p.pair[t.dataset.swpair]=t.value;else delete p.pair[t.dataset.swpair];swSavePref(p);renderSwView();return}if(t.id==='swFromStart'){p.fromStart=t.checked;swSavePref(p);renderSwView()}else if(t.id==='swMonth'&&swB&&/^\d{4}-\d{2}$/.test(t.value)){if(swB.gen){swGen(t.value);return}swB.ym=t.value;renderSwView()}});
// v124: 삼우 달마다 중간저장 — 세원 중간저장 표 erp_pay_months를 site='삼우1공장'/'삼우2공장'으로 같이 씀 (DB 변경 없음)
// 저장: 가치업 기록(이름·부서·출퇴근만, 계좌 없음)·달·고른 것(이름 짝·공휴일·사람별 수당)·올린 삼우 파일(있으면). 불러오면 그대로 다시 만듦
let swSaved=null,swSavedBusy=false,swSavedErr='',swSavedSite='';
function swSite(){const P=swPlantNow();return swIsDh(P)?`대한전선 ${DH_TEAM[P]}`:`삼우${P}공장`}
function swSaveMsg(t,k){const m=$('swSaveMsg');if(m){m.textContent=t||'';m.className=k||''}}
function swB64(buf){const a=new Uint8Array(buf);let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode.apply(null,a.subarray(i,i+32768));return btoa(s)}
function swUnB64(b){const s=atob(b),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a}
function swTime(t){const d=new Date(t);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`}
async function swListSaved(){if(swSavedBusy)return;swSavedBusy=true;const site=swSite();
  try{const {data,error}=await sb.from('erp_pay_months').select('ym,saved_by,saved_at').eq('site',site).order('ym',{ascending:false});if(error)throw error;swSaved=data||[];swSavedErr=''}
  catch(e){swSaved=[];swSavedErr=/erp_pay_months|relation|schema cache|does not exist/i.test(e.message||'')?'중간저장 표가 아직 없습니다 (SQL 설치 필요)':'저장 목록을 못 불러왔습니다: '+(e.message||e)}
  swSavedSite=site;swSavedBusy=false;swSaveUi();if(swB&&swG)autoSaveLater('sw')}
function swSaveUi(){const sel=$('swSaved');if(!sel)return;if(swSaved===null||swSavedSite!==swSite()){if(!swSavedBusy){swSaved=null;swSaveMsg('');swListSaved()}return}
  const cur=sel.value,ym=swB?.ym||'';
  sel.innerHTML=`<option value="">${swSaved.length?'저장한 달 고르기':'저장한 달 없음'}</option>`+swSaved.map(x=>`<option value="${esc(x.ym)}">${esc(x.ym.slice(0,4))}년 ${+x.ym.slice(5)}월 · ${esc(swTime(x.saved_at))}${x.saved_by?' '+esc(x.saved_by):''}</option>`).join('');
  if(cur&&swSaved.some(x=>x.ym===cur))sel.value=cur;
  $('swSave').disabled=!swB||!swG||!!swSavedErr||swGenBusy;$('swSave').textContent=ym?`${+ym.slice(5)}월 중간저장`:'이 달 중간저장';$('swLoadSaved').disabled=!swSaved.length;
  mbRender('sw',swSaved,ym);if(swSavedErr)swSaveMsg(swSavedErr,'bad')}
function swPrefOf(P,ym){const p=swPref(),pick=(o,pre)=>{const r={};Object.entries(o||{}).forEach(([k,v])=>{if(k.startsWith(pre))r[k]=v});return r};
  return{dec:pick(p.dec,`${P}|${ym}|`),pair:pick(p.pair,`${P}|`),set:(p.set||{})[P]||{},hol:(p.hol||{})[`${P}|${ym}`]||null,fromStart:p.fromStart,pdf:(p.pdf||{})[`${P}|${ym}`]||null,pdfFix:pick(p.pdfFix,`${P}|${ym}|`),pdfOurs:pick(p.pdfOurs,`${P}|${ym}|`),pdfKeep:pick(p.pdfKeep,`${P}|${ym}|`),pdfPair:(p.pdfPair||{})[P]||{},dg:(p.dg||{})[P]||null,dgMemo:(p.dgMemo||{})[P]||null,setMemo:(p.setMemo||{})[P]||null,dgHist:(p.dgHist||{})[P]||null,dgYm:(p.dgYm||{})[P]||null,slip:(p.slip||{})[`${P}|${ym}`]||null,slipLab:(p.slipLab||{})[P]||null}} // v160: 지난달 도급직 파일에서 가져온 시급·부서·메모, 지난달 청구서 메모도 중간저장에 넣어 다른 컴퓨터·다음에도 씀
async function swSaveMonth(auto){if(swDelBusy)return;while(swSaving)await swSaving.catch(()=>{});if(swDelBusy||(auto&&swGP!==swPlantNow()))return;const q=swSaveMonth0(auto);swSaving=q;try{return await q}finally{if(swSaving===q)swSaving=null}}
async function swSaveMonth0(auto){if(!swB||!swG)return;const P=swB.plant||swPlantNow(),ym=swB.ym,site=swIsDh(P)?`대한전선 ${DH_TEAM[P]}`:`삼우${P}공장`,key=site+'|'+ym,sig=swSig();
  if(!auto&&!AUTO.own.has(key)&&swSaved?.some(x=>x.ym===ym)&&!confirm(`${+ym.slice(5)}월은 이미 저장돼 있습니다. 지금 내용으로 덮어쓸까요?`))return;
  const g=new Map();swG.forEach((v,k)=>g.set(k,{...v}));
  const data={v:1,plant:P,ym,gen:!!swB.gen,g:pyPack(g),nameG:$('swNameG').textContent,file:!swB.gen&&swB.buf?{name:swB.file,b64:swB64(swB.buf)}:null,pref:swPrefOf(P,ym)},at=new Date().toISOString();
  // v272: 다른 컴퓨터·다른 창에서 그 사이 저장했으면 저절로 덮어쓰지 않음
  if(AUTO.own.has(key)&&AUTO.at[key]){const {data:c}=await sb.from('erp_pay_months').select('saved_at,saved_by').eq('site',site).eq('ym',ym).maybeSingle();
    if(c&&+new Date(c.saved_at)!==+new Date(AUTO.at[key])){if(auto){AUTO.own.delete(key);swSaveMsg(`다른 화면에서 ${+ym.slice(5)}월을 저장했습니다${c.saved_by?` (${c.saved_by})`:''}. 덮어쓰지 않게 자동저장을 멈췄습니다. 불러오거나 [중간저장]을 눌러 주세요.`,'bad');return}
      if(!confirm(`${+ym.slice(5)}월을 다른 화면에서 저장했습니다${c.saved_by?` (${c.saved_by})`:''}. 지금 내용으로 덮어쓸까요?`))return}}
  swSaveMsg(auto?'자동 저장하는 중…':'저장하는 중…');$('swSave').disabled=true;
  try{const {error}=await sb.from('erp_pay_months').upsert({site,ym,data,saved_by:myAccount?.name||null,saved_at:at},{onConflict:'site,ym'});if(error)throw error;
    AUTO.own.add(key);AUTO.at[key]=at;AUTO.sig[key]=sig;swSaved=null;await swListSaved();$('swSaved').value=ym;swSaveMsg(auto?`✓ 자동 저장됨 ${autoHm()}`:`✓ ${+ym.slice(5)}월 저장했습니다 · 이제 바꿀 때마다 자동 저장`,'ok')}
  catch(e){swSaveMsg('저장 못 함: '+(/erp_pay_months|relation|schema cache/i.test(e.message||'')?'중간저장 표가 아직 없습니다 (SQL 설치 필요)':(e.message||e)),'bad');$('swSave').disabled=false}}
async function swLoadMonth(skip){const ym=$('swSaved').value,site=swSite();if(!ym)return swSaveMsg('불러올 달을 고르세요','bad');
  if(swB&&!skip&&!confirm(`지금 화면 내용 대신 ${+ym.slice(5)}월 저장본을 불러올까요? (저장 안 한 고친 것은 사라집니다)`))return;
  swSaveMsg('불러오는 중…');
  try{const {data,error}=await sb.from('erp_pay_months').select('data,saved_at,saved_by').eq('site',site).eq('ym',ym).maybeSingle();if(error)throw error;if(!data)throw new Error('저장본이 없습니다');if(site!==swSite())return;
    const D=data.data||{},P=D.plant||swPlantNow(),q=D.pref||{},p=swPref();
    p.dec=p.dec||{};/* v163: 불러와도 이 기기에서 고른 것은 지우지 않음 — 저장본엔 없고 여기만 있는 고른 것이 사라지던 문제(신아르카디). 같은 칸이면 이 기기 것 */Object.entries(q.dec||{}).forEach(([k,v])=>{if(!(k in p.dec))p.dec[k]=v});
    p.pair={...(p.pair||{}),...(q.pair||{})};p.set=p.set||{};p.set[P]={...(p.set[P]||{}),...(q.set||{})};if(q.dg&&Object.keys(q.dg).length){p.dg=p.dg||{};p.dg[P]={...(p.dg[P]||{}),...q.dg}}if(q.dgMemo){p.dgMemo=p.dgMemo||{};p.dgMemo[P]=q.dgMemo}if(q.setMemo){p.setMemo=p.setMemo||{};p.setMemo[P]=q.setMemo}if(q.dgHist){p.dgHist=p.dgHist||{};const HI=p.dgHist[P]=p.dgHist[P]||{};Object.entries(q.dgHist).forEach(([n,m])=>{HI[n]={...m,...(HI[n]||{})}})}if(q.dgYm){p.dgYm=p.dgYm||{};if(!p.dgYm[P]||q.dgYm>p.dgYm[P])p.dgYm[P]=q.dgYm}if(q.hol){p.hol=p.hol||{};p.hol[`${P}|${ym}`]=q.hol}if(q.fromStart!==undefined)p.fromStart=q.fromStart;if(q.pdf){p.pdf=p.pdf||{};p.pdf[`${P}|${ym}`]=q.pdf}{p.pdfFix=p.pdfFix||{};p.pdfOurs=p.pdfOurs||{};p.pdfKeep=p.pdfKeep||{};const has=k=>{const a=swpAltK(k);return[p.pdfFix,p.pdfOurs].some(o=>Object.keys(o).some(x=>swpAltK(x)===a))};Object.entries(q.pdfFix||{}).forEach(([k,v])=>{if(!has(k))p.pdfFix[k]=v});Object.entries(q.pdfOurs||{}).forEach(([k,v])=>{if(!has(k))p.pdfOurs[k]=v});Object.entries(q.pdfKeep||{}).forEach(([k,v])=>{if(!(k in p.pdfKeep))p.pdfKeep[k]=v})}if(q.pdfPair){p.pdfPair=p.pdfPair||{};p.pdfPair[P]={...(p.pdfPair[P]||{}),...q.pdfPair}}/* v170: 공제·명세서 — 사람별로 합침(이 기기 우선) */if(q.slip){p.slip=p.slip||{};const SK=`${P}|${ym}`,cur=p.slip[SK]||{};p.slip[SK]={...q.slip,...cur}}if(q.slipLab){p.slipLab=p.slipLab||{};p.slipLab[P]={...q.slipLab,...(p.slipLab[P]||{})}}swSavePref(p);
    swGUse(P);swG=D.g?pyUnpack(D.g):null;swGOff[P]=!swG&&!!D.gDel;swAskYm=swG?'':ym;$('swNameG').textContent=swG?(D.nameG||`✓ 가치업 · ${swG.size}명`):PY_NAMEG0;
    delete swBy[P];AUTO.own.add(site+'|'+ym);AUTO.at[site+'|'+ym]=data.saved_at;const when=`${swTime(data.saved_at)} 저장${data.saved_by?' · '+data.saved_by:''}`;
    if(D.file?.b64){swB=await swLoadBook(new File([swUnB64(D.file.b64)],D.file.name));swB.ym=ym;swB.label=`✓ ${D.file.name} (저장본)`;$('swNameB').textContent=swB.label;renderSwView()}
    else{swB=null;if(swG)await swGen(ym);else renderSwView()}
    if(swB&&swG)AUTO.sig[site+'|'+ym]=swSig();
    swSaveMsg(`✓ ${+ym.slice(5)}월 저장본을 불러왔습니다 (${when})`,'ok')}
  catch(e){swSaveMsg('불러오지 못함: '+(e.message||e),'bad')}}
$('swSave').onclick=()=>swSaveMonth();
$('swLoadSaved').onclick=()=>swLoadMonth();
// v134: ⑤ 급여명세서(세원) — 「세원 N월 급여명세서」 명세표 시트 모양 그대로(1인 A4 가로 한 장, 13칸×34줄). 값은 ④ 도급비 계산과 같은 사람 줄에서 가져옴.
// 화면에서 노란 칸을 고치면 그 달 설정(mon[ym][이름].sl)에 저장(중간저장에도 들어감). 4대보험·선지급·미사용 연차는 원래 파일처럼 손으로 넣음. 소득세는 비우면 지급합계×3.3%(10원 반올림).
const SL_H=[11.25,16.5,16.5,16.5,17.25,14.25,14.25,16.5,17.25,14.25,17.25,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,17.25,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5,16.5];
const slDown=v=>Math.trunc(v/10)*10; // ROUNDDOWN(x,-1)
function pySlipRows(){const rows=pyDgRows();return rows.sort((a,b)=>pyHwa(a)-pyHwa(b)||(a.hire||'9999').localeCompare(b.hire||'9999'))}
function pySlipCalc(o){const s=o.mm.sl||{},G=o.G,num=(k,d)=>s[k]!=null&&s[k]!==''?+s[k]:d,lab=(k,d)=>s[k]!=null&&s[k]!==''?s[k]:d;
  const hr=(k,d)=>num('h_'+k,d),am=(k,d)=>num('a_'+k,d);
  const P=[];const add=(k,l,h,rate)=>{const H=hr(k,h);P.push({k,l,h:H,a:am(k,rate==null?0:xr(H*G*rate))})};
  add('base','기본급(H)',o.I,1);add('ot','연장수당(H)',o.N,1.5);add('hw','특근수당(H)',o.O,1.5);add('ho','특근연장 수당(H)',o.P,2);add('ng','심야수당(H)',o.Q,0.5);
  P.push({k:'tr',l:'교통비',a:am('tr',o.AB+o.AC),span:1});
  P.push({k:'ret',l:lab('l_ret','전월소급분'),h:hr('ret',o.R),a:am('ret',o.AD)});
  const p19=o.AA?['직책수당',o.AA]:['연차수당',o.U],p20=['기타수당',o.AE];
  P.push({k:'p19',l:lab('l_p19',p19[0]),a:am('p19',p19[1]),span:1});P.push({k:'p20',l:lab('l_p20',p20[0]),a:am('p20',p20[1]),span:1});
  const pay=slDown(P.reduce((t,x)=>t+(+x.a||0),0));
  const lateH=hr('late',o.M),D=[{k:'np',l:'국민연금',a:num('np',0)},{k:'hi',l:'건강보험',a:num('hi',0)},{k:'ei',l:'고용보험',a:num('ei',0)},{k:'lt',l:'장기요양',a:num('lt',0)},
    {k:'late',l:'지각/조퇴(H)',h:lateH,a:am('late',xr(lateH*G)),late:1},{k:'adv',l:lab('l_adv','선지급'),a:num('adv',gbAdvSum('세원',pyYm(),o.r.name)),gb:!(s.adv!=null&&s.adv!=='')&&gbAdvSum('세원',pyYm(),o.r.name)>0},{k:'oth',l:lab('l_oth',''),a:num('oth',0)},
    {k:'cnt',l:'미사용 연차갯수',a:num('cnt',''),cnt:1},{k:'tax',l:'소득세/지방소득세',a:num('tax',xr(pay*0.033,-1)),auto:!(s.tax!=null&&s.tax!=='')}];
  const ded=D.filter(x=>!x.cnt).reduce((t,x)=>t+(+x.a||0),0);
  return{P,D,pay,ded,net:slDown(pay-ded),s}}
function pySlipDays(o){const Y=+pyS.from.slice(0,4),M=+pyS.from.slice(5,7),last=new Date(Y,M,0).getDate(),hol=pyRes.hol,cm=new Map(o.r.cells.filter(Boolean).map(c=>[c.d,c])),out=[];
  for(let d=1;d<=31;d++){if(d>last){out.push(null);continue}const ymd=`${Y}-${String(M).padStart(2,'0')}-${String(d).padStart(2,'0')}`,w=new Date(Y,M-1,d).getDay(),k=w===6?'토':(w===0||hol.has(ymd))?'휴':'평';
    const x={d,w,k,v:['','','','','','','']};if(ymd>=pyS.from&&ymd<=pyS.to&&!((o.hire&&ymd<o.hire)||(o.term&&ymd>o.term))){const c=cm.get(ymd),f=pyFinal(c);x.v[0]=pyDayCode(c,ymd,hol)||'';
      if(f){x.v[1]=f.잔업||'';x.v[2]=f.특근||'';x.v[3]=f.특근잔업||'';x.v[4]=f.심야||'';x.v[5]=f.시간공제?-f.시간공제:'';if(!o.r.hwa&&(f.tr||[]).length)x.v[6]=f.tr.join('/')}}
    out.push(x)}return out}
const slN=(v,d=0)=>v===''||v==null?'':Number(v).toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d});
/* v258: 급여명세서 인쇄(모든 회사 공통) — 가로 A4 한 장에 한 사람. wrap = 명세서들이 든 화면 요소, title = PDF로 저장할 때 파일 이름.
   이름 붙인 페이지(slipA4, 여백 0)라 브라우저가 위아래에 붙이는 날짜·사이트 이름이 들어갈 자리가 없고, 공문·달력 인쇄에는 영향 없음. 줄이 많아 긴 명세서는 한 장에 맞게 줄임 */
let slipDone=null;
const slipWho=s=>s?.value?'_'+s.selectedOptions[0].textContent.trim():'';
function slipPrint(wrap,title){if(!wrap)return;slipDone?.();$('swsPrintHost')?.remove();const h=document.createElement('div'),old=document.title;h.id='swsPrintHost';
  wrap.querySelectorAll('.slip,.sws-slip').forEach(s=>{const pg=document.createElement('div'),c=s.cloneNode(true);pg.className='slip-pg'+(s.classList.contains('slip')?' sl':'');c.querySelectorAll('input.sws-lab').forEach(i=>i.replaceWith(document.createTextNode(i.value)));
    if(!pg.classList.contains('sl')&&s.offsetHeight>715)c.style.zoom=(715/s.offsetHeight).toFixed(3);pg.appendChild(c);h.appendChild(pg)});
  document.body.appendChild(h);document.title=title;document.body.classList.add('print-sws');const done=()=>{document.title=old;document.body.classList.remove('print-sws');h.remove();window.removeEventListener('afterprint',done);slipDone=null};slipDone=done;window.addEventListener('afterprint',done);
  Promise.all([...h.querySelectorAll('img')].map(x=>x.decode().catch(()=>{}))).then(()=>window.print())}
function pySlipHtml(o,i,X){const c=pySlipCalc(o),n=esc(o.r.name),Y=+pyS.from.slice(0,4),M=+pyS.from.slice(5,7),pd=X.payDate||'',W='일월화수목금토';
  const inp=(k,v,cls='',num=1)=>`<input class="sl-in ${cls}" data-sln="${n}" data-k="${k}" value="${esc(v===''||v==null?'':String(v))}"${num?' inputmode="decimal"':''}>`;
  const money=(k,v,ed)=>ed?inp(k,v===0||v===''?'':v,'r'):`<span class="r">${slN(v)}</span>`;
  const pd2=pd?`${pd.slice(0,4)}년${pd.slice(5,7)}월${pd.slice(8,10)}일`:'';
  const pr=(x,j)=>{const r=11+j;if(x.span)return`<td colspan="2" class="lab">${x.k==='tr'?esc(x.l):inp('l_'+x.k,x.l,'c',0)}</td><td colspan="4" class="amt">${inp('a_'+x.k,x.a?slN(x.a):'','r')}</td>`;
    return`<td colspan="2" class="lab">${x.k==='ret'?inp('l_ret',x.l,'c',0):esc(x.l)}</td><td colspan="2" class="hr">${inp('h_'+x.k,x.h?slN(x.h,1):'','r')}</td><td colspan="2" class="amt">${inp('a_'+x.k,x.a?slN(x.a):'','r')}</td>`};
  const dr=x=>{if(x.late)return`<td colspan="2" class="lab">${esc(x.l)}</td><td colspan="2" class="yel">${inp('h_late',x.h?slN(x.h,1):'','r')}</td><td colspan="2" class="yel">${inp('a_late',x.a?slN(x.a):'','r')}</td>`;
    const lab=x.k==='adv'||x.k==='oth'?inp('l_'+x.k,x.l,'c',0):esc(x.l);
    return`<td colspan="2" class="lab">${lab}</td><td colspan="4" class="amt${x.k==='adv'?' yel':''}${x.k==='tax'&&x.auto?' auto':''}">${inp(x.k,x.cnt?x.a:(x.a?slN(x.a):''),'r')}</td>`};
  const days=pySlipDays(o),lab=['요일','날짜','출근','잔업','특근','특근잔업','야간','지각,조퇴 외','기타'];
  const strip=`<table class="sl-days"><colgroup><col style="width:53pt">${days.map(()=>'<col>').join('')}</colgroup>${lab.map((l,ri)=>`<tr${ri<2?' class="hd"':''}><th>${l}</th>${days.map(x=>{if(!x)return'<td class="no"></td>';const cl=x.k==='토'?'sat':x.k==='휴'?'sun':'';
      const v=ri===0?W[x.w]:ri===1?x.d:x.v[ri-2];return`<td class="${cl}">${esc(String(v??''))}</td>`}).join('')}</tr>`).join('')}</table>`;
  const P=c.P,D=c.D;
  return`<div class="slip" data-sli="${i}"><table class="sl-t"><colgroup>${Array.from({length:13},(_,k)=>`<col style="width:${k===9?60:54}pt">`).join('')}</colgroup>
  <tr style="height:${SL_H[0]}pt"><td colspan="13" class="b-b"></td></tr>
  <tr style="height:${SL_H[1]}pt"><td colspan="9" rowspan="4" class="title">급 여 지 급 명 세 서</td><td class="k">근무지</td><td colspan="3" class="v">(주)가나안산업</td></tr>
  <tr style="height:${SL_H[2]}pt"><td class="k">부서명</td><td colspan="3" class="v">${esc(o.dept)}</td></tr>
  <tr style="height:${SL_H[3]}pt"><td class="k">성명</td><td colspan="3" class="v">${n}</td></tr>
  <tr style="height:${SL_H[4]}pt"><td class="k">기본시급</td><td colspan="3" class="v r">${slN(o.G)} </td></tr>
  <tr style="height:${SL_H[5]}pt"><td colspan="9" class="ym">${Y} 년  ${M}월</td><td class="k kb">급여지급일</td><td colspan="3" class="v vb">${pd2}</td></tr>
  <tr style="height:${SL_H[6]}pt"><td colspan="9" class="sec">1. 실 지급액</td><td colspan="4" class="b-t"></td></tr>
  <tr style="height:${SL_H[7]}pt"><td colspan="3" class="h8 l">지급합계</td><td colspan="3" class="h8">공제합계</td><td colspan="3" class="h8 rr"><b>실 수령액</b></td><td class="side-l"></td><td colspan="3"></td></tr>
  <tr style="height:${SL_H[8]}pt"><td colspan="3" class="t9 l r">${slN(c.pay)} </td><td colspan="3" class="t9 r">${slN(c.ded)} </td><td colspan="3" class="t9 rr r"><b>${slN(c.net)} </b></td><td class="side-l"></td><td colspan="3"></td></tr>
  <tr style="height:${SL_H[9]}pt"><td colspan="2" class="sec">2. 지급내역</td><td colspan="7" class="sec"></td><td colspan="3" class="b-b"></td><td></td></tr>
  <tr style="height:${SL_H[10]}pt"><td colspan="6" class="hd2">지급항목</td><td colspan="6" class="hd2">공제항목</td><td class="side-lr"></td></tr>
  ${P.map((x,j)=>`<tr style="height:${SL_H[11+j]}pt" class="it${j===0?' first':''}${j===8?' last':''}">${pr(x,j)}${dr(D[j])}<td class="side-lr"></td></tr>`).join('')}
  <tr style="height:${SL_H.slice(20,30).reduce((a,b)=>a+b,0)}pt"><td colspan="13" class="strip">${strip}</td></tr>
  <tr style="height:${SL_H[30]}pt"><td colspan="4"></td><td colspan="4" class="thx">노고에 대단히 감사드립니다.</td><td colspan="5"></td></tr>
  <tr style="height:${SL_H[31]}pt"><td colspan="4"></td><td colspan="4" class="dt">${pd?`${pd.slice(0,4)} 년  ${+pd.slice(5,7)}월  ${pd.slice(8,10)}일`:''}</td><td colspan="5"></td></tr>
  <tr style="height:${SL_H[32]}pt"><td colspan="13"></td></tr><tr style="height:${SL_H[33]}pt"><td colspan="13"></td></tr>
  </table><img class="sl-logo" src="erp-sign-logo.png" alt=""></div>`}
function pySlipRender(){{const ym=pyYm();if(ym&&!gbReady('세원',ym)){$('pyOut').innerHTML='<p class="py-help">가불을 불러오는 중…</p>';gbLoad('세원',ym).then(()=>{if(currentTab==='급여'&&pyTab==='sl'&&pyYm()===ym)pySlipRender()});return}}const rows=pySlipRows(),X=pySlipX(),M=+pyS.from.slice(5,7);
  $('pyOut').innerHTML=`<p class="py-help">「세원 ${M}월 급여명세서」 명세표 모양 그대로, 한 사람이 A4 가로 한 장입니다. 값은 ④ 도급비에서 가져오고, <b>칸을 눌러 바로 고칠 수 있습니다</b>(고친 칸은 파란 글씨, 지우면 원래 값). 4대보험·미사용 연차는 손으로 넣고, 선지급은 왼쪽 급여 메뉴 「가불」에 넣은 합계가 들어갑니다(칸에서 고치면 그 값). 소득세는 비워 두면 지급합계 × 3.3%입니다.${pyOutSet().size?` <b>도급비에서 뺀 사람(${[...pyOutSet()].map(esc).join(', ')})도 명세서에는 나옵니다.</b>`:''}</p>
  <div class="py-bar"><label>급여지급일 <input type="date" class="dg-in" id="slPayDate" value="${esc(X.payDate||'')}"></label><label>사람 <select id="slWho"><option value="">전체 ${rows.length}명</option>${rows.map((o,i)=>`<option value="${i}"${String(i)===pySlipWho?' selected':''}>${esc(o.r.name)}</option>`).join('')}</select></label><button type="button" class="ghost sm" id="slPrint">인쇄</button><button type="button" class="primary sm" id="slXlsx">명세서 엑셀 받기</button></div>
  <div class="sl-wrap" id="slWrap">${rows.map((o,i)=>pySlipWho===''||String(i)===pySlipWho?pySlipHtml(o,i,X):'').join('')}</div>`;
  document.querySelectorAll('#slWrap .sl-in').forEach(el=>{const nm=el.dataset.sln,k=el.dataset.k,o=rows.find(r=>r.r.name===nm),s=o?.mm.sl||{};if(s[k]!=null&&s[k]!=='')el.classList.add('ed')})}
let pySlipWho='';
function pySlipX(){const P=pyPref(),ym=pyS.from.slice(0,7),x=((P.mon||{})[ym]||{})._||{};return{payDate:x.payDate||''}}
$('payView').addEventListener('change',e=>{const t=e.target;
  if(t.id==='slPayDate')pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{};x.payDate=t.value});
  else if(t.id==='slWho'){pySlipWho=t.value;renderPayView()}
  else if(t.classList.contains('sl-in'))pyDgSave((P,ym)=>{const nm=t.dataset.sln,p=P.mon[ym][nm]=P.mon[ym][nm]||{},s=p.sl=p.sl||{},k=t.dataset.k,v=t.value.trim().replace(/,/g,'');
    if(v==='')delete s[k];else s[k]=/^l_/.test(k)?t.value.trim():(isFinite(+v)?+v:v)})});
$('payView').addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;
  if(t.id==='slPrint')slipPrint($('slWrap'),`세원 ${pyS.from.slice(5,7)}월 급여명세서${slipWho($('slWho'))}`);
  else if(t.id==='slXlsx')pySlipExcel().catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)))});
// 근태 칸(원래 파일은 그림) → PNG 그림으로 그려서 엑셀에 붙임
function pySlipStripPng(o){const days=pySlipDays(o),lab=['요일','날짜','출근','잔업','특근','특근잔업','야간','지각,조퇴 외','기타'],W='일월화수목금토',k=3,Wd=707*k,Hd=163*k,lw=53*k,cw=(Wd-lw)/31,rh=Hd/9;
  const cv=document.createElement('canvas');cv.width=Wd;cv.height=Hd;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,Wd,Hd);g.textAlign='center';g.textBaseline='middle';
  for(let r=0;r<9;r++){g.fillStyle='#ccecff';g.fillRect(0,r*rh,lw,rh);g.fillStyle='#000';g.font=`${6.5*k}pt "Malgun Gothic",sans-serif`;g.fillText(lab[r],lw/2,r*rh+rh/2)
    days.forEach((x,i)=>{const X0=lw+i*cw;if(!x){g.fillStyle='#f1f5f9';g.fillRect(X0,r*rh,cw,rh);return}if(x.k!=='평'){g.fillStyle=x.k==='토'?'#d9e1f2':'#fcd5b4';g.fillRect(X0,r*rh,cw,rh)}
      const v=r===0?W[x.w]:r===1?x.d:x.v[r-2];if(v===''||v==null)return;g.fillStyle=x.k==='휴'?'#e00':'#000';g.font=`${r<2?'bold ':''}${6.5*k}pt "Malgun Gothic",sans-serif`;g.fillText(String(v),X0+cw/2,r*rh+rh/2)})}
  g.strokeStyle='#777';g.lineWidth=1;for(let r=0;r<=9;r++){g.beginPath();g.moveTo(0,r*rh);g.lineTo(Wd,r*rh);g.stroke()}g.beginPath();g.moveTo(0.5,0);g.lineTo(0.5,Hd);g.stroke();for(let i=0;i<=31;i++){const X0=lw+i*cw;g.beginPath();g.moveTo(X0,0);g.lineTo(X0,Hd);g.stroke()}
  return cv.toDataURL('image/png')}
// v277: 원본 「세원 N월 급여명세서」처럼 한 시트에서 사람이 오른쪽으로 이어짐(한 사람 13칸×34줄 = A4 가로 1장, 95%). 전에는 아래로 이어 붙였고, 기본 글꼴 설정이 원본과 달라 엑셀에서 칸이 넓어져 오른쪽이 잘렸음
async function pySlipExcel(){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');
  const rows=pySlipRows().filter((o,i)=>pySlipWho===''||String(i)===pySlipWho),X=pySlipX(),Y=+pyS.from.slice(0,4),M=+pyS.from.slice(5,7),pd=X.payDate;
  const wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('명세표',{views:[{showGridLines:false}],properties:{defaultRowHeight:16.5}});
  ws.pageSetup={paperSize:9,orientation:'landscape',scale:95,fitToPage:false,margins:{left:2.7/2.54,right:1.5/2.54,top:1.3/2.54,bottom:0,header:0.8/2.54,footer:0.8/2.54},horizontalCentered:false,printArea:`A1:${xlCol(rows.length*13-1)}34`};
  rows.forEach((o,i)=>{ws.getColumn(i*13+10).width=10}); // 원본처럼 J열만 10, 나머지는 기본 너비(맑은 고딕 11 기준 72px — 아래 slipXlsxFix)
  SL_H.forEach((h,k)=>{ws.getRow(k+1).height=h});
  let logo=null;try{const b=await (await fetch('erp-sign-logo.png')).arrayBuffer();logo=wb.addImage({buffer:b,extension:'png'})}catch(e){}
  const F='맑은 고딕',fnt=(sz=10,b=false)=>({name:F,size:sz,bold:b}),M2='medium',T='thin',HR='hair';
  const bd=(c,l,t,r,b)=>{const o={};if(l)o.left={style:l};if(t)o.top={style:t};if(r)o.right={style:r};if(b)o.bottom={style:b};c.style={...c.style,border:o}}; // 합친 칸끼리 테두리를 같이 쓰면 왼쪽 테두리가 지워져서 칸마다 따로
  const mg=(a)=>ws.mergeCells(a);const MON='#,##0;[Red]-#,##0',HRS='#,##0.0;[Red]-#,##0.0';
  rows.forEach((o,i)=>{const c=pySlipCalc(o),C0=i*13,K=L=>xlCol(xlIdx(L)+C0),A=(L,n)=>K(L)+n,cell=(L,n)=>ws.getCell(A(L,n));
    for(let n=1;n<=34;n++)for(let k=0;k<13;k++){const cc=ws.getCell(n,C0+k+1);cc.font=fnt(n>=31?11:10);cc.alignment={horizontal:'center',vertical:'middle'}}
    'ABCDEFGHIJKLM'.split('').forEach(L=>bd(cell(L,1),0,0,0,M2));
    mg(`${A('A',2)}:${A('I',5)}`);Object.assign(cell('A',2),{value:'급 여 지 급 명 세 서',font:fnt(26,true)});
    for(let n=2;n<=5;n++){bd(cell('A',n),M2,n===2?M2:0,0,0);bd(cell('I',n),0,n===2?M2:0,M2,n===5?T:0)}for(const L of 'BCDEFGH')bd(cell(L,2),0,M2,0,0);for(const L of 'ABCDEFGHI')bd(cell(L,5),L==='A'?M2:0,0,L==='I'?M2:0,T);
    const kv=[['근무지','(주)가나안산업'],['부서명',o.dept],['성명',o.r.name],['기본시급',o.G]];
    kv.forEach(([k,v],j)=>{const n=2+j;cell('J',n).value=k;cell('J',n).font=fnt(10,true);bd(cell('J',n),M2,j===0?M2:HR,HR,HR);mg(`${A('K',n)}:${A('M',n)}`);const vc=cell('K',n);vc.value=v;if(j===3){vc.numFmt='#,##0';vc.alignment={horizontal:'center',vertical:'middle'}}
      bd(vc,HR,j===0?M2:HR,0,HR);bd(cell('M',n),0,j===0?M2:HR,M2,HR)});
    mg(`${A('A',6)}:${A('I',6)}`);Object.assign(cell('A',6),{value:`${Y} 년  ${M}월`,font:fnt(12,true)});for(const L of 'ABCDEFGHI')bd(cell(L,6),L==='A'?M2:0,T,L==='I'?M2:0,M2);
    cell('J',6).value='급여지급일';cell('J',6).font=fnt(10,true);bd(cell('J',6),M2,HR,HR,M2);mg(`${A('K',6)}:${A('M',6)}`);if(pd){cell('K',6).value=new Date(pd+'T00:00:00Z');cell('K',6).numFmt='yyyy"년" mm"월" dd"일"'}bd(cell('K',6),HR,HR,0,M2);bd(cell('M',6),0,HR,M2,M2);
    Object.assign(cell('A',7),{value:'1. 실 지급액',font:fnt(10,true),alignment:{horizontal:'left',vertical:'middle'}});for(const L of 'ABCDEFGHI')bd(cell(L,7),0,M2,0,M2);for(const L of 'JKLM')bd(cell(L,7),0,M2,0,0);
    [['A','C','지급합계'],['D','F','공제합계'],['G','I','실 수령액']].forEach(([a,b,t],j)=>{mg(`${A(a,8)}:${A(b,8)}`);mg(`${A(a,9)}:${A(b,9)}`);cell(a,8).value=t;if(j===2)cell(a,8).font=fnt(10,true);
      for(const L of 'ABCDEFGHI'.slice('ABCDEFGHI'.indexOf(a),'ABCDEFGHI'.indexOf(b)+1)){bd(cell(L,8),L===a?(j===0?M2:T):0,M2,L===b?(j===2?M2:T):0,T);bd(cell(L,9),L===a?(j===0?M2:T):0,T,L===b?(j===2?M2:T):0,M2)}});
    bd(cell('J',8),M2);bd(cell('J',9),M2); // v277: 맨 오른쪽(M8·M9)에 혼자 남던 검은 세로줄 뺌(사용자 12-30)
    const rg=s=>s.replace(/([A-M])(\d+)/g,(_,L,n)=>A(L,n));
    const auto=k=>c.s['a_'+k]==null||c.s['a_'+k]==='';
    cell('A',9).value={formula:rg('ROUNDDOWN(SUM(E12:F16,C17,E18,C19,C20),-1)'),result:c.pay};cell('D',9).value={formula:rg('SUM(I12:L15,K16,I17,I18:L18,I20:L20)'),result:c.ded};cell('G',9).value={formula:rg('ROUNDDOWN(SUM(A9-D9),-1)'),result:c.net};
    ['A','D','G'].forEach(L=>{cell(L,9).numFmt=MON;cell(L,9).alignment={horizontal:'center',vertical:'middle'}});cell('G',9).font=fnt(10,true);
    mg(`${A('A',10)}:${A('B',10)}`);Object.assign(cell('A',10),{value:'2. 지급내역',font:fnt(10,true),alignment:{horizontal:'left',vertical:'middle'}});for(const L of 'ABCDEFGHI')bd(cell(L,10),0,M2,0,M2);for(const L of 'JKL')bd(cell(L,10),0,0,0,M2);
    mg(`${A('A',11)}:${A('F',11)}`);mg(`${A('G',11)}:${A('L',11)}`);cell('A',11).value='지급항목';cell('G',11).value='공제항목';cell('A',11).font=fnt(10,true);cell('G',11).font=fnt(10,true);
    for(const L of 'ABCDEFGHIJKL')bd(cell(L,11),L==='A'||L==='G'?M2:0,M2,L==='F'||L==='L'?M2:0,M2);
    const rate={base:1,ot:1.5,hw:1.5,ho:2,ng:0.5};
    c.P.forEach((x,j)=>{const n=12+j;mg(`${A('A',n)}:${A('B',n)}`);cell('A',n).value=x.l;
      if(x.span){mg(`${A('C',n)}:${A('F',n)}`);const v=cell('C',n);v.value=x.a?Math.round(x.a):null;v.numFmt=MON;v.alignment={horizontal:'center',vertical:'middle'}}
      else{mg(`${A('C',n)}:${A('D',n)}`);mg(`${A('E',n)}:${A('F',n)}`);const h=cell('C',n);h.value=x.h||null;h.numFmt=HRS;h.alignment={horizontal:'center',vertical:'middle'};const a=cell('E',n);
        a.value=rate[x.k]&&auto(x.k)?{formula:`${A('C',n)}*${A('K',5)}${rate[x.k]!==1?'*'+rate[x.k]:''}`,result:x.a||0}:(x.a?Math.round(x.a):null);a.numFmt=MON;a.alignment={horizontal:'center',vertical:'middle'}}});
    c.D.forEach((x,j)=>{const n=12+j;mg(`${A('G',n)}:${A('H',n)}`);cell('G',n).value=x.l||null;
      if(x.late){mg(`${A('I',n)}:${A('J',n)}`);mg(`${A('K',n)}:${A('L',n)}`);const h=cell('I',n),a=cell('K',n);h.value=x.h||null;h.numFmt=HRS;a.value=auto('late')?{formula:`${A('I',n)}*${A('K',5)}`,result:x.a||0}:(x.a||null);a.numFmt=MON;
        [h,a,cell('J',n),cell('L',n)].forEach(z=>{z.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF00'}};z.alignment={horizontal:'center',vertical:'middle'}})}
      else{mg(`${A('I',n)}:${A('L',n)}`);const a=cell('I',n);a.value=x.k==='tax'&&x.auto?{formula:`ROUND(${A('A',9)}*0.033,-1)`,result:x.a}:(x.a===''||x.a==null||x.a===0&&!x.cnt?null:x.a);a.numFmt=x.cnt?'General':MON;a.alignment={horizontal:'center',vertical:'middle'};
        if(x.k==='adv')for(const L of 'IJKL')cell(L,n).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF00'}}}});
    for(let n=12;n<=20;n++)for(const L of 'ABCDEFGHIJKL'){const left=L==='A'?M2:'ACEGIK'.includes(L)?T:0,right=L==='L'?M2:'BDFHJ'.includes(L)?T:0;bd(cell(L,n),left,n===12?M2:HR,right,n===20?M2:HR)}
    for(let n=11;n<=20;n++)bd(cell('M',n),M2);
    for(const L of 'ABCDEFGHIJKL')if(!cell(L,21).border?.top)bd(cell(L,21),0,M2);
    try{const img=wb.addImage({base64:pySlipStripPng(o),extension:'png'});ws.addImage(img,{tl:{col:C0,row:20.05},br:{col:C0+13,row:29.9}})}catch(e){}
    mg(`${A('E',31)}:${A('H',31)}`);Object.assign(cell('E',31),{value:'노고에 대단히 감사드립니다.',font:fnt(11,true)});mg(`${A('E',32)}:${A('H',32)}`);cell('E',32).value=pd?`${pd.slice(0,4)} 년  ${+pd.slice(5,7)}월  ${pd.slice(8,10)}일`:'';
    if(logo!=null)ws.addImage(logo,{tl:{col:C0+8,row:30.1},ext:{width:61*96/72,height:60*96/72}})});
  const buf=await slipXlsxFix(await wb.xlsx.writeBuffer(),rows.length),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  a.download=`세원 ${M}월 급여명세서(생산,식당,프레스)${rows.length===1?'_'+rows[0].r.name:''}.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
/* 기본 글꼴을 원본과 같은 맑은 고딕 11로(칸 너비 기준이 됨), 13칸마다 페이지 나누기. ExcelJS에 이 두 기능이 없어 파일을 직접 고침 */
async function slipXlsxFix(buf,n){await pyZipLib();const zip=await JSZip.loadAsync(buf),S='xl/styles.xml',W='xl/worksheets/sheet1.xml';
  zip.file(S,(await zip.file(S).async('string')).replace(/(<fonts\b[^>]*>)<font>[\s\S]*?<\/font>/,'$1<font><sz val="11"/><color theme="1"/><name val="맑은 고딕"/><family val="2"/><charset val="129"/><scheme val="minor"/></font>'));
  if(n>1){const b=Array.from({length:n-1},(_,i)=>`<brk id="${(i+1)*13}" max="1048575" man="1"/>`).join('');zip.file(W,(await zip.file(W).async('string')).replace(/<drawing /,`<colBreaks count="${n-1}" manualBreakCount="${n-1}">${b}</colBreaks><drawing `))}
  return zip.generateAsync({type:'arraybuffer',compression:'DEFLATE'})}
// v135: 퇴직금(세원) — 도급비 파일의 퇴직금 개인 시트 규칙 그대로. 퇴사한 달 포함 앞 3개월(달 날수), 기본급=그달 기본급, 연장=잔업·특근×1.5+특잔×2+심야×0.5,
// 기타=기능수당+교통비+전월소급+기타수당+직책수당(연차수당 뺌, 10월 주금란·김주해로 확인), 공제=지각조퇴. 달 총액 10원 반올림. 퇴직금=ROUND(합계/총일수×근무일수/365×30,-1)+미지급연차(시급×8×일수)
// 지난 달 값은 그 달 중간저장(data.dgsum)에서 가져오고, 없으면 화면에서 직접 넣음. 설정은 mon[ym]._.rt[이름]
function pyDgSum(){try{const tr=new Map(pyTrRows().map(o=>[o.r.name,o])),o={};pyDgRows().forEach(r=>{const t=tr.get(r.r.name)||{};
  o[r.r.name]={G:r.G,I:r.I,T:r.T,N:r.N,O:r.O,P:r.P,Q:r.Q,M:r.M,W:r.W,X:r.X,Y:r.Y,Z:r.Z,V:r.V,AA:r.AA,AB:r.AB,AC:r.AC,AD:r.AD,AE:r.AE,U:r.U,hire:r.hire,term:r.term,dept:r.dept,H:r.H,day:rtDaysOf(r,t.wk),
    tr:{조:t.c?.조||0,정:t.c?.정||0,잔:t.c?.잔||0,night:t.amt||0}}});return o}catch(e){return null}}
// v254: 세원 퇴직금 첫 달이 중간부터면(예 8/7~8/31) 날짜 비율 대신 그날부터 실제 근무한 것으로 계산 (사용자 12-28 「실제로 근무한 날 기준」). 25~26년 실제 퇴직금 파일로 맞춘 규칙:
// 기본급 = 그 기간 인정일(토요일 빼고 결근·무급·무휴 뺌)뺌)이 그달 반 이상이면 209−8×빠진 날, 아니면 8×인정일 · 연장·지각 = 그 기간 시간만 · 야간교통비 = 온전한 주 10만, 잘린 주는 야간 1일 2만 · 조정잔 = 그 기간 횟수 · 전월소급 = 전부 · 기타수당(AE) = 날짜를 알 수 없어 뺌(화면에 표시)
// 하루 기록 D[일] = [k,잔업,특근,특근잔업,심야,지각,'조정잔'] — k: n 야간, d 주간, l 유급·주휴·연차, x 결근·무급·무휴·기록 없음
const rtK=t=>/(결근|무급|무휴|퇴사)/.test(t)||!t?'x':t==='야'?'n':t==='주'?'d':'l';
// v278: 조가 바뀐 주의 날에는 8번째 값(야간조에 낀 공휴일·연차로 셌으면 1, 아니면 0)을 붙여 퇴직금에서도 같은 날 수로 셈
function rtDaysOf(r,wk){try{const o={};r.r.cells.forEach(x=>{if(!x||x.d.slice(0,7)!==pyS.from.slice(0,7))return;const d=+x.d.slice(8),w=new Date(x.d+'T00:00:00').getDay(),f=pyFinal(x)||{},T=x.s.근태||'';
  const worked=x.c.none?!!(x.s.기본||x.s.잔업||x.s.심야):true,k=r.bh.lostD.has(d)?'x':w===0||pyRes.hol.has(x.d)||/(년차|연차|유급|경조|휴가|주휴)/.test(T)||!worked?'l':(x.c.none?f.night:x.c.night)?'n':'d';
  o[d]=[k,f.잔업||0,f.특근||0,f.특근잔업||0,f.심야||0,-(f.시간공제||0),(f.tr||[]).join('')]});
  const y=+pyS.from.slice(0,4),m=+pyS.from.slice(5,7),last=new Date(y,m,0).getDate();for(let d=1;d<=last;d++)if(!o[d])o[d]=[r.bh.lostD.has(d)?'x':'l',0,0,0,0,0,''];(wk||[]).forEach(w=>{if(w.mix)w.ds.forEach((d,i)=>{o[+d.slice(8)][7]=w.cr[i]})});return o}catch(e){return null}}
function rtFileDays(sh){const out={};sh.filter(x=>/^근태표\d*\s*$/.test(x.name)).forEach(x=>{const R=x.rows,num=r=>{const c=[];for(let k=7;k<38;k++){const v=r[k];if(v!=null&&v!==''&&+v>=1&&+v<=31)c.push([k,+v])}return c};
  const cols=R.filter(r=>r&&/^(날짜|요일)$/.test(String(r[6]??'').trim())).map(num).find(c=>c.length>27);if(!cols)return; // 8·10·11월 파일은 「날짜」「요일」 줄이 서로 바뀌어 있음
  R.forEach((r,i)=>{if(!r||String(r[6]??'').trim()!=='출근')return;const nm=String(r[1]??'').trim();if(!nm||out[nm])return;const L={};for(let k=1;k<8;k++){const q=R[i+k];if(!q||String(q[6]??'').trim()==='출근')break;L[String(q[6]??'').replace(/[\s,]/g,'')]=q}
    const o={};let any=false;cols.forEach(([c,d])=>{const n=k=>pyNum(L[k]?.[c]),t=String(r[c]??'').trim();if(t)any=true;o[d]=[rtK(t),n('잔업'),n('특근'),n('특근잔업'),n('야간'),n('지각조퇴외'),String(L.기타?.[c]??'').replace(/[^조정잔]/g,'')]});if(any)out[nm]=o})});return out}
function rtPart(D,ym,from,S){const y=+ym.slice(0,4),m=+ym.slice(5),last=new Date(y,m,0).getDate(),d0=+from.slice(8),wd=d=>new Date(y,m-1,d).getDay(),g=d=>D[d]||['x',0,0,0,0,0,''],G=S.G,H=S.H||0;
  let full=0,rec=0;const h=[0,0,0,0,0];for(let d=1;d<=last;d++){if(wd(d)!==6)full++;if(d<d0)continue;const q=g(d);if(wd(d)!==6&&q[0]!=='x')rec++;for(let k=0;k<5;k++)h[k]+=+q[k+1]||0}
  const I=rec*2>=full?209-8*(full-rec):8*rec,[N,O,P,Q,M]=h;
  const nightOf=own=>{let nightAll=0,night=0,alt=0;for(let d=1;d<=last;d++){if(d>1&&wd(d)!==1)continue;const w=[];for(let e=d;e<=last&&(e===d||wd(e)!==1);e++)if(wd(e)>0&&wd(e)<6)w.push(e);if(w.length<3)continue;
    const k=w.map(e=>g(e)[0]),dd=k.includes('d'),isN=w.map((e,i)=>k[i]==='n'||!!g(e)[7]||(own&&dd&&k[i]==='l'&&g(e)[7]==null&&pyNightOwn(k,i).k==='n')),n=isN.filter(Boolean).length,a=!k.includes('n')?0:dd?n*20000:PY_NIGHT_WEEK;nightAll+=a;if(w[0]>=d0){night+=a;alt+=a}else{night+=Math.min(a,w.filter((e,i)=>e>=d0&&isN[i]).length*20000);alt+=n*20000}}return{nightAll,night,alt}};
  const cnt=(tr,a)=>{const c={조:0,정:0,잔:0};for(let d=a;d<=last;d++)for(const k of tr(d))c[k]++;return c},won_=c=>c.조*PY_TR.조+c.정*PY_TR.정+c.잔*PY_TR.잔,bill=(S.AB||0)+(S.AC||0);
  const t1=d=>g(d)[6]||'',t2=d=>{const q=g(d);return q[0]!=='n'&&((wd(d)===6&&q[2]>=8&&!q[4])||(q[0]==='d'&&q[1]>=2.5))?'잔':''};
  const fitN=(N,t)=>[N.nightAll,N.alt].includes(bill-won_(cnt(t,1))),N0=nightOf(false),N1=nightOf(true),{nightAll,night,alt}=!fitN(N0,t1)&&!fitN(N0,t2)&&(fitN(N1,t1)||fitN(N1,t2))?N1:N0; // 날짜별 표시가 없는 최종 파일은 두 방식 중 금액이 맞는 쪽
  const fit=t=>[nightAll,alt].includes(bill-won_(cnt(t,1))),t=fit(t1)?t1:fit(t2)?t2:t1,chk=!fit(t),c=cnt(t,d0),tr=won_(c);
  const AA=xr((I+(N+O)*1.5+P*2)*H,-1);
  return{part:true,G,H,I,N,O,P,Q,M,T:G*I,V:-G*M,W:G*N*1.5,X:G*O*1.5,Y:G*P*2,Z:G*Q*0.5,AA,AB:0,AC:night+tr,AD:S.AD||0,AE:0,tr:{...c,night},cutAE:S.AE||0,chk,rec,full}}
const pyRtCache={},pyRtHist={};let pyRtBusy=false;
const ymAdd=(ym,k)=>{const d=new Date(+ym.slice(0,4),+ym.slice(5,7)-1+k,1);return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`};
async function pyRtLoad(yms){const need=yms.filter(y=>!(y in pyRtCache));if(!need.length||pyRtBusy)return;pyRtBusy=true;
  try{const {data}=await sb.from('erp_pay_months').select('ym,dgsum:data->dgsum').eq('site',PY_SITE).in('ym',need);(data||[]).forEach(r=>{pyRtCache[r.ym]=r.dgsum||r.data?.dgsum||null})}catch(e){}
  // v138: 지난 달 세원 도급비 파일 값(사용자 PC 「3. 근로자 급여」에서 읽어 SQL로 넣은 표 erp_pay_hist). 표가 없으면(SQL 설치 전) 그냥 넘어감
  try{const {data,error}=await sb.from('erp_pay_hist').select('ym,data').eq('site',PY_SITE).in('ym',need);if(!error)(data||[]).forEach(r=>{pyRtHist[r.ym]=r.data||null})}catch(e){}
  need.forEach(y=>{if(!(y in pyRtCache))pyRtCache[y]=null});pyRtBusy=false;if(pyTab==='rt'||pyTab==='dg'||pyTab==='sl')renderPayView()}
function pyRtCfg(){const P=pyPref(),ym=pyS.from.slice(0,7),x=((P.mon||{})[ym]||{})._||{};return{rt:x.rt||{},add:x.rtAdd||[],pay:x.payDate||'',file:x.rtFile||{}}}
// v140: 기간 = 퇴사 다음 날에서 거꾸로 3개월(원본 김운석 12/14~3/13, 김선희 4/11~7/10처럼 앞뒤 달 일부 → 4칸). 기산일 = 입사일(사용자 12-02).
// 근무 1년 안 되는 자동 퇴사자는 뺌(사용자 12-02). 직접 고른 사람은 1년 안 돼도 보여 주되 '대상 아님' 표시.
const ymdAdd=(d,k)=>{const t=new Date(d+'T00:00:00');t.setDate(t.getDate()+k);return pyYmd(t)};
function rtStart(term){const t=new Date(term+'T00:00:00');t.setDate(t.getDate()+1);const y=t.getFullYear(),m=t.getMonth()-3,d=t.getDate(),last=new Date(y,m+1,0).getDate();return pyYmd(new Date(y,m,Math.min(d,last)))}
const rtDays=(a,b)=>Math.round((new Date(b+'T00:00:00')-new Date(a+'T00:00:00'))/864e5)+1;
let pyRtSkip=[];
function pyRtPerson(nm,ym,C,rows,cur){const o=rows.find(r=>r.r.name===nm),emp=o?.emp||pyEmp(nm),s=C.rt[nm]||{},G=o?.G||+emp?.hourly_wage||0;
  const term=s.term||o?.term||emp?.termination_date||'',base=s.base||o?.hire||emp?.hire_date||'';
  const S=term?rtStart(term):'',months=[];
  if(S){for(let y=S.slice(0,7);y<=term.slice(0,7);y=ymAdd(y,1)){const md=new Date(+y.slice(0,4),+y.slice(5,7),0).getDate(),mS=y+'-01',mE=`${y}-${String(md).padStart(2,'0')}`,from=S>mS?S:mS,to=term<mE?term:mE;
    const fs=C.file[y]?.sum?.[nm]||pyRtHist[y]?.sum?.[nm],ss=y===ym?cur[nm]:pyRtCache[y]?.[nm],src=(y===ym?ss||fs:fs||ss),m=(s.m||{})[y]||{},days=rtDays(from,to),first=from>mS,dsrc=first&&[fs,ss].find(z=>z?.day);
    const act=dsrc?rtPart(dsrc.day,y,from,dsrc):null,r=first&&src&&!act?days/md:1,src2=act||src,v=act?{T:act.T,ext:act.W+act.X+act.Y+act.Z,etc:act.AA+act.AC+act.AD,ded:act.V}:{T:src?src.T*r:null,ext:src?(src.W+src.X+src.Y+src.Z)*r:null,etc:src?(src.AA+src.AB+src.AC+src.AD+src.AE)*r:null,ded:src?(src.V||0)*r:null};
    ['T','ext','etc','ded'].forEach(k=>{if(m[k]!=null&&m[k]!==''&&!(k!=='ded'&&+m[k]<0))v[k]=+m[k]}); // v168: 기본급·연장·기타에 음수 직접 입력(마우스 휠로 잘못 바뀐 값)은 무시
    const ok=v.T!=null,tot=ok?xr((v.T||0)+(v.ext||0)+(v.etc||0)+(v.ded||0),-1):0,pro=first&&src&&!act&&['T','ext','etc','ded'].some(k=>m[k]==null||m[k]==='');
    months.push({ym:y,from,to,days,md,first,src:src2,act,v,m,ok,tot,pro,from_:(act?(dsrc===fs?'도급비 파일':'중간저장'):y===ym&&ss?'이번 달':src===fs&&fs?'도급비 파일':src?'중간저장':(Object.keys(m).length?'직접 입력':''))})}}
  const work=term&&base?rtDays(base,term):0,dsum=months.reduce((a,x)=>a+x.days,0),sum=months.reduce((a,x)=>a+x.tot,0);
  const bonus=+s.bonus||0,leave=+s.leave||0,avg=sum+bonus/4+leave/4,ann=+s.ann||0,day=G*8;
  const L25=dsum&&work?xr(avg/dsum*work/365*30,-1):0,K27=L25+day*ann,tax=(+s.tax1||0)+(+s.tax2||0);
  return{nm,o,emp,s,G,term,base,months,work,dsum,sum,bonus,leave,avg,ann,day,L25,K27,tax,net:K27-tax,miss:months.filter(x=>!x.ok).length,pay:s.pay||C.pay||'',short:work<365}}
function pyRtList(){const ym=pyS.from.slice(0,7),mE=pyYmd(new Date(+ym.slice(0,4),+ym.slice(5,7),0)),C=pyRtCfg(),rows=pyDgRows(),cur=pyDgSum()||{};
  const auto=rows.filter(o=>o.term&&o.term.slice(0,7)===ym&&o.term<=mE).map(o=>o.r.name).filter(n=>!C.add.includes(n));
  const L=[...auto.map(n=>pyRtPerson(n,ym,C,rows,cur)),...C.add.map(n=>pyRtPerson(n,ym,C,rows,cur))];
  pyRtLoad([...new Set(L.flatMap(x=>x.months.map(m=>m.ym)).filter(y=>y!==ym))]);
  pyRtSkip=L.filter(x=>x.short&&auto.includes(x.nm));return L.filter(x=>!(x.short&&auto.includes(x.nm)))}
const rtLab=m=>`${m.from.slice(2,4)}.${m.from.slice(5,7)}/${m.from.slice(8)}~${m.to.slice(5,7)}/${m.to.slice(8)}`;
const rtWon=v=>v==null||v===''?'':won(v);
function pyRtRender(){const L=pyRtList(),ym=pyS.from.slice(0,7),rows=pyDgRows(),inL=new Set(L.map(x=>x.nm));
  const f=(nm,k,v,t='number',ph='')=>`<input type="${t}" class="dg-in" data-rtn="${esc(nm)}" data-k="${k}" value="${esc(v??'')}" placeholder="${esc(ph)}">`;
  $('pyOut').innerHTML=`<p class="py-help">이번 달 퇴사자는 자동으로 나옵니다. 퇴사한 달을 포함한 앞 3개월로 계산합니다. 지난 달 값은 [지난 달 도급비 엑셀 넣기]로 그 달 세원 도급비 파일(청구내역서)을 넣으면 거기서 가져오고, 없으면 그 달 중간저장에서 가져옵니다. 첫 달이 중간부터면(예 8/7~8/31) 그 날부터 실제 근무한 날로 계산합니다. 둘 다 없는 달은 노란 칸에 직접 넣어 주세요. 계산한 퇴직금은 ④ 도급비 청구내역서 퇴직금 줄과 표지(퇴직금)에 자동으로 들어갑니다.</p>
  <div class="py-bar"><label>이름 골라 보기 <select id="rtAdd"><option value="">고르기</option>${pyRtPick(inL)}</select></label><span>퇴직금 합계 <b>${won(L.filter(x=>!x.short).reduce((a,x)=>a+x.net,0))}</b>원 · ${L.filter(x=>!x.short).length}명</span><label class="ghost sm rt-fbtn">지난 달 도급비 엑셀 넣기<input type="file" id="rtFile" accept=".xls,.xlsx" multiple hidden></label>${L.some(x=>!x.short)?'<button type="button" class="primary sm" id="rtXlsx">퇴직금 엑셀 받기</button>':''}</div>
  ${pyRtSkip.length?`<div class="ml-msg">이번 달 퇴사자 중 근무 1년이 안 돼 뺀 사람: ${pyRtSkip.map(x=>`${esc(x.nm)}(${x.work}일)`).join(', ')}</div>`:''}
  ${(()=>{const F=pyRtCfg().file,k=Object.keys(F).sort();return k.length?`<div class="rt-files">넣은 도급비 파일: ${k.map(y=>`<span>${+y.slice(5)}월 · ${esc(F[y].file||'')} · ${Object.keys(F[y].sum||{}).length}명 <button type="button" class="ghost sm" data-rtfdel="${y}">빼기</button></span>`).join('')}</div>`:''})()}
  <div id="rtFileMsg" class="ml-msg" hidden></div>
  ${L.length?L.map(x=>`<div class="rt-card"><div class="rt-h"><b>${esc(x.nm)}</b><span>${esc(x.o?.dept||x.emp?.department||'')} · 시급 ${won(x.G)}</span>${C_rtDel(x)}
    <label>기산일 ${f(x.nm,'base',x.base,'date')}</label><label>퇴사일 ${f(x.nm,'term',x.term,'date')}</label><label>지급일 ${f(x.nm,'pay',x.pay,'date')}</label>
    <label>미지급 연차(일) ${f(x.nm,'ann',x.s.ann)}</label><label>상여금 ${f(x.nm,'bonus',x.s.bonus)}</label><label>연차 내역 ${f(x.nm,'leave',x.s.leave)}</label><label>퇴직소득세 ${f(x.nm,'tax1',x.s.tax1)}</label><label>퇴직주민세 ${f(x.nm,'tax2',x.s.tax2)}</label></div>
    ${x.short?`<div class="ml-msg bad">근무일수 ${x.work}일 — 1년이 안 돼 퇴직금 대상이 아닙니다(직접 고른 사람이라 보여 줌). 엑셀·도급비에는 안 들어갑니다.</div>`:''}
    <div class="py-wrap"><table class="py-list rt-t"><thead><tr><th>기간</th><th>일수</th><th>기본급</th><th>연장근로수당</th><th>기타수당</th><th>공제(조퇴)</th><th>지급총액</th><th>값 출처</th></tr></thead><tbody>
    ${x.months.map(m=>`<tr class="${m.ok?'':'miss'}"><td>${rtLab(m)}</td><td>${m.days}</td>${['T','ext','etc','ded'].map(k=>`<td><input type="number" class="dg-in${m.src?'':' need'}" data-rtn="${esc(x.nm)}" data-m="${m.ym}" data-k="${k}" value="${m.m[k]??''}" placeholder="${m.v[k]!=null?Math.round(m.v[k]):''}"></td>`).join('')}<td><b>${m.ok?won(m.tot):''}</b></td><td>${m.from_||'<span class="ng">값 없음</span>'}${m.pro?` <span class="ng">· 날짜 비율 ${m.days}/${m.md} — 위 [지난 달 도급비 엑셀 넣기]로 ${+m.ym.slice(5)}월 도급비 파일을 넣으면 실제 근무한 날로 계산합니다</span>`:''}${m.act?` <span class="rt-act">· 실제 근무한 날 기준</span>${m.act.chk?'<span class="ng"> · 교통비가 그 달 청구서와 안 맞음 (확인)</span>':''}${m.act.cutAE?`<span class="ng"> · 그 달 기타수당 ${won(m.act.cutAE)}원은 뺌 (확인)</span>`:''}`:''}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>합계</td><td>${x.dsum}</td><td colspan="4"></td><td><b>${won(x.sum)}</b></td><td></td></tr></tfoot></table></div>
    <div class="rt-res">근무일수 <b>${x.work}</b>일 · 3개월 평균임금 ${won(x.avg)} ÷ ${x.dsum} × ${x.work} ÷ 365 × 30 = <b>${won(x.L25)}</b>${x.ann?` + 미지급 연차 ${won(x.day)}×${x.ann}`:''} → 퇴직금 <b class="ok">${won(x.K27)}</b>${x.tax?` · 공제 ${won(x.tax)} · 지급 <b>${won(x.net)}</b>`:''}${x.miss?` <span class="ng">(${x.miss}달 값 없음)</span>`:''}</div></div>`).join(''):'<div class="ml-msg">이번 달 퇴사자가 없습니다. 위에서 사람을 더할 수 있습니다.</div>'}`}
// v136: 지난 달 세원 도급비 엑셀(원본 .xls 또는 ERP 최종본)의 청구내역서에서 사람별 값 읽기 → 이 달 설정(mon[ym]._.rtFile)에 넣어 중간저장과 같이 저장
const RT_COL={G:6,H:7,M:12,N:13,O:14,P:15,Q:16,T:19,V:21,W:22,X:23,Y:24,Z:25,AA:26,AB:27,AC:28,AD:29,AE:30};
function pyRtFileYm(name,sh,ym){let mo=null;const t=String(name).normalize('NFC').match(/(\d{1,2})\s*월/);if(t)mo=+t[1];
  if(!mo)for(const x of sh.filter(x=>/표지|근태표$/.test(x.name)))for(const r of x.rows.slice(0,15))for(const c of r||[]){const m=String(c??'').match(/(?:^|\D)(\d{1,2})\s*월/);if(m&&+m[1]>=1&&+m[1]<=12){mo=+m[1];break}}
  if(!mo||mo>12)return'';for(let k=1;k<=12;k++){const y=ymAdd(ym,-k);if(+y.slice(5)===mo)return y}return''}
function pyRtParse(sh){const x=sh.find(x=>/^청구내역서/.test(x.name.trim()));if(!x)throw new Error('청구내역서 시트가 없습니다');
  const hr=x.rows.findIndex(r=>r&&String(r[2]??'').replace(/\s/g,'')==='성명');if(hr<0)throw new Error('청구내역서에서 "성명" 머리줄을 못 찾았습니다');
  const H=x.rows[hr].map(v=>String(v??'').replace(/\s/g,''));if(!/기본급/.test(H[19])||!/시급/.test(H[6]))throw new Error('청구내역서 칸 순서가 세원 도급비 양식과 다릅니다');
  const o={};let blank=0;for(const r of x.rows.slice(hr+1)){const nm=String(r?.[2]??'').trim();if(!nm){if(++blank>5)break;continue}blank=0;
    if(/합계|소계|일용직|^계$/.test(nm))continue;const v={};for(const k in RT_COL)v[k]=pyNum(r[RT_COL[k]]);if(!v.T&&!v.W&&!v.X)continue;o[nm]=v}
  if(!Object.keys(o).length)throw new Error('청구내역서에서 사람을 못 찾았습니다');
  try{const D=rtFileDays(sh);Object.keys(o).forEach(n=>{if(D[n])o[n].day=D[n]})}catch(e){console.warn('근태표 날짜별 읽기 실패',e)}return o}
async function pyRtFiles(fs){const ym=pyS?.from?.slice(0,7);if(!ym||!fs.length)return;const ok=[],bad=[];
  for(const f of fs){try{const sh=await pyRows(f),y=pyRtFileYm(f.name,sh,ym);if(!y)throw new Error('몇 월 파일인지 모르겠습니다. 파일 이름에 "N월"을 넣어 주세요');
    const sum=pyRtParse(sh);pyDgSave((P,m)=>{const x=P.mon[m]._=P.mon[m]._||{};(x.rtFile=x.rtFile||{})[y]={file:f.name.normalize('NFC'),sum}});ok.push(`${+y.slice(5)}월 ${Object.keys(sum).length}명`)}
    catch(e){bad.push(`${f.name}: ${e.message||e}`)}}
  const m=$('rtFileMsg');if(m){m.hidden=false;m.className='ml-msg'+(bad.length?' bad':'');m.textContent=[ok.length?'✓ 넣음: '+ok.join(', '):'',...bad].filter(Boolean).join(' / ')}}
function pyRtPick(inL){const rows=pyDgRows(),seen=new Set(),o=[];
  const E=(typeof employees!=='undefined'?employees:[]).filter(e=>siteOf(e)==='세원').map(e=>({nm:pyName(e.name),term:e.termination_date||''}));
  [...E.filter(e=>e.term).sort((a,b)=>b.term.localeCompare(a.term)),...rows.map(r=>({nm:r.r.name,term:r.term||''})),...E.filter(e=>!e.term)].forEach(e=>{if(!e.nm||seen.has(e.nm)||inL.has(e.nm))return;seen.add(e.nm);o.push(`<option value="${esc(e.nm)}">${esc(e.nm)}${e.term?' (퇴사 '+esc(e.term)+')':''}</option>`)});return o.join('')}
function C_rtDel(x){return pyRtCfg().add.includes(x.nm)?`<button type="button" class="ghost sm" data-rtdel="${esc(x.nm)}">빼기</button>`:''}
function pyRtAuto(){try{return pyRtList().filter(x=>x.K27&&!x.short).map(x=>({name:x.nm,amt:x.K27,auto:true}))}catch(e){return[]}}
$('payView').addEventListener('change',e=>{const t=e.target;
  if(t.id==='rtFile'){pyRtFiles([...t.files]);t.value='';return}
  if(t.id==='rtAdd'&&t.value)pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{};(x.rtAdd=x.rtAdd||[]).push(t.value)});
  else if(t.dataset.rtn)pyDgSave((P,ym)=>{const x=P.mon[ym]._=P.mon[ym]._||{},rt=x.rt=x.rt||{},s=rt[t.dataset.rtn]=rt[t.dataset.rtn]||{},k=t.dataset.k,v=t.value;
    if(t.dataset.m){const m=(s.m=s.m||{})[t.dataset.m]=(s.m[t.dataset.m]||{});if(v===''||(k!=='ded'&&+v<0))delete m[k];else m[k]=+v}else if(v==='')delete s[k];else s[k]=t.type==='number'?+v:v})});
// v168: 숫자 칸에 커서 둔 채 마우스 휠을 굴리면 값이 -1·-2·-3으로 바뀌던 문제(최홍준 10월 기본급 -3) → 휠 굴리면 칸에서 빠져나와 값 안 바뀜
$('payView').addEventListener('wheel',e=>{const t=e.target;if(t.tagName==='INPUT'&&t.type==='number'&&document.activeElement===t)t.blur()},{passive:true});
$('payView').addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;
  if(t.dataset.rtfdel)pyDgSave((P,ym)=>{const x=P.mon[ym]._||{};if(x.rtFile)delete x.rtFile[t.dataset.rtfdel]});
  else if(t.dataset.rtdel)pyDgSave((P,ym)=>{const x=P.mon[ym]._||{};x.rtAdd=(x.rtAdd||[]).filter(n=>n!==t.dataset.rtdel)});
  else if(t.id==='rtXlsx')pyRtExcel().catch(er=>alert('엑셀을 만들지 못했습니다: '+(er.message||er)))});
// 퇴직금 엑셀: 원래 퇴직금 시트(틀 tpl/sewon-retire.xlsx)를 사람마다 한 장씩, 메모도 원래처럼
function pyRtNotes(m,G){const s=m.src;if(!s)return{};const n={},L=[];const hh=(l,h,a)=>{if(h)L.push(`${l} ${h}시간 / ${won(a)}원`)};
  hh('잔업',s.N,s.W);hh('특근',s.O,s.X);hh('특잔',s.P,s.Y);hh('심야',s.Q,s.Z);if(L.length)n.ext=L.join('\n')+`\n\n총 ${won(s.W+s.X+s.Y+s.Z)}원`;
  const E=[];if(s.AA)E.push(`직책수당 ${won(s.AA)}원`);if(!s.tr){if(s.AB)E.push(`기능수당 ${won(s.AB)}원`);if(s.AC)E.push(`교통비 ${won(s.AC)}원`)}const t=s.tr||{};if(t.night)E.push(`심야 교통비 ${won(t.night)}원`);if(t.조)E.push(`조기교통비 ${t.조}개`);if(t.정)E.push(`정시교통비 ${t.정}개`);if(t.잔)E.push(`잔업교통비 ${t.잔}개`);
  if(s.AD)E.push(`전월소급분 ${won(s.AD)}원`);if(s.AE)E.push(`기타수당 ${won(s.AE)}원`);if(E.length)n.etc=E.join('\n')+`\n\n총 ${won(s.AA+s.AB+s.AC+s.AD+s.AE)}원`;
  if(s.M)n.ded=`지조 ${s.M}시간`;return n}
// v162: 퇴직금 엑셀을 ExcelJS 대신 틀 파일을 그대로 복사해서 칸만 채우는 방식(도급비 최종본과 같은 방식)으로 — ExcelJS로 만든 파일이 엑셀에서 빈 화면으로 열림(사용자 12-02)
// 사람마다 틀 시트 1장, 수식은 그대로 넣고 값도 미리 계산(pyXlCalc), 메모는 xlWriteComments
async function pyRtExcel(){const L=pyRtList().filter(x=>!x.short);if(!L.length)return;await pyZipLib();
  const res=await fetch('tpl/sewon-retire.xlsx',{cache:'no-cache'});if(!res.ok)throw new Error('퇴직금 틀 파일을 불러오지 못했습니다.');
  const zip=await JSZip.loadAsync(await res.arrayBuffer()),sx0=await zip.file('xl/worksheets/sheet1.xml').async('string');
  const names=[],used=new Set();L.forEach(x=>{let b=String(x.nm||'이름없음').replace(/[\\\/?*\[\]:']/g,'').slice(0,28)||'이름없음',n=b,k=2;while(used.has(n.toLowerCase()))n=b.slice(0,25)+'('+(k++)+')';used.add(n.toLowerCase());names.push(n)});
  const WS={},notes={};
  L.forEach((x,si)=>{const X=new PyXS(sx0),nm=names[si];WS[nm]=X;const NL=notes[nm]=[];
    const set=(a,v)=>X.set(a,v==null||v===''?null:v),F=(a,f)=>X.set(a,null,f),note=(a,t)=>{if(t)NL.push({ref:a,text:t})};
    set('B5',x.nm);set('B6',x.emp?.resident_no||'');set('B7',x.emp?.address||'');set('B8',xlSerial(x.o?.hire||x.emp?.hire_date));set('B9',xlSerial(x.base));set('B10',xlSerial(x.term));
    F('B11','B10-B9+1');F('F11','B11');F('B12',`${x.G}*8`);
    const cols=(x.months.length>3?[['C','C']]:[]).concat([['D','E'],['F','G'],['H','J']]).slice(0,Math.max(3,x.months.length));
    x.months.forEach((m0,i)=>{const[c]=cols[i],G=x.G,m=m0.pro?{...m0,src:null}:m0,s=m.src,nt=pyRtNotes(m,G);
      set(c+'15',rtLab(m0));set(c+'16',m0.days);
      if(m0.pro)note(c+'15',`${+m0.ym.slice(5)}월 금액 × ${m0.days}/${m0.md}일 (날짜 비율, 확인 필요)`);
      if(!m.ok)return;const mm=m.m||{},I=s?(s.I!=null?s.I:(G?s.T/G:null)):null;
      if(s&&mm.T==null&&I!=null&&Number.isFinite(I)&&Math.abs(I*G-s.T)<0.5)F(c+'17',`${+I.toFixed(4)}*${G}`);else set(c+'17',Math.round(m.v.T));
      const ex=[[s?.N,1.5],[s?.O,1.5],[s?.P,2],[s?.Q,0.5]].filter(a=>a[0]);if(s&&mm.ext==null&&Math.abs(ex.reduce((t,[h,r])=>t+G*h*r,0)-m.v.ext)<0.5){const p=ex.map(([h,r])=>`${G}*${h}*${r}`);if(p.length)F(c+'18',p.join('+'))}else set(c+'18',m.v.ext?Math.round(m.v.ext):null);
      if(s&&mm.etc==null){const p=[s.AA,s.AB+s.AC,s.AD,s.AE].filter(Boolean);if(p.length)F(c+'19',p.join('+'))}else set(c+'19',m.v.etc?Math.round(m.v.etc):null);
      if(m.v.ded){if(s&&mm.ded==null&&s.M&&Math.abs(s.M*G+s.V)<0.5)F(c+'20',`-${s.M}*${G}`);else set(c+'20',Math.round(m.v.ded))}
      [['ext',18],['etc',19],['ded',20]].forEach(([k,r])=>note(c+r,nt[k]))});
    F('C21','ROUND(SUM(C17:C20),-1)'); // 틀에 C21 수식이 없어서 4달째(C열) 합계가 빠지지 않게 늘 넣음
    // 상여금 칸은 B22:D22 합친 칸이라 값은 B22 — 틀의 K22(=C22/G22)는 늘 0이 돼서 B22로 고침
    if(x.bonus)set('B22',x.bonus);if(x.leave)set('D23',x.leave);F('K22','B22/G22');
    if(x.ann)set('G26',x.ann);if(x.s.tax1)set('L32',+x.s.tax1);if(x.s.tax2)set('L33',+x.s.tax2);
    if(x.pay)set('A39',xlSerial(x.pay));else{X.set('J40',null)}
    if(si===0)X.d.getElementsByTagNameNS(X.ns,'sheetView')[0]?.setAttribute('tabSelected','1')});
  const cr=pyXlCalc(WS,[]);if(cr.err)console.warn('퇴직금 수식 계산 못 한 칸',cr.errs);
  // 시트 파일·통합문서 목록 다시 쓰기
  zip.remove('xl/worksheets/sheet1.xml');
  let ct=await zip.file('[Content_Types].xml').async('string');ct=ct.replace(/<Override PartName="\/xl\/worksheets\/sheet1\.xml"[^>]*\/>/,'');
  let rel=await zip.file('xl/_rels/workbook.xml.rels').async('string');rel=rel.replace(/<Relationship [^>]*Id="rId1"[^>]*\/>/,'');
  const sh=[],dn=[];
  names.forEach((nm,i)=>{const p=`xl/worksheets/sheet${i+1}.xml`,rid=`rIdS${i+1}`;zip.file(p,WS[nm].xml());
    ct=ct.replace('</Types>',`<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
    rel=rel.replace('</Relationships>',`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/></Relationships>`);
    sh.push(`<sheet name="${xlEsc(nm)}" sheetId="${i+1}" state="visible" r:id="${rid}"/>`);dn.push(`<definedName name="_xlnm.Print_Area" localSheetId="${i}">'${xlEsc(nm)}'!$A$1:$L$43</definedName>`)});
  zip.file('[Content_Types].xml',ct);zip.file('xl/_rels/workbook.xml.rels',rel);
  let wbx=await zip.file('xl/workbook.xml').async('string');
  wbx=wbx.replace(/<sheets>[\s\S]*<\/sheets>/,`<sheets>${sh.join('')}</sheets>`).replace(/<definedNames>[\s\S]*<\/definedNames>/,`<definedNames>${dn.join('')}</definedNames>`);
  if(!/xmlns:r=/.test(wbx.slice(0,400)))wbx=wbx.replace('<workbook ','<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ');
  zip.file('xl/workbook.xml',wbx);
  for(let i=0;i<names.length;i++)await xlWriteComments(zip,`xl/worksheets/sheet${i+1}.xml`,notes[names[i]]);
  const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',compression:'DEFLATE'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download=`세원 ${+pyS.from.slice(5,7)}월 퇴직금 정산${L.length===1?'_'+L[0].nm:''}.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
// ===== v170: 삼우 급여명세서 + 이달 공제 (사용자 12-02) =====
// 바탕화면 7·8월 삼우 명세서 파일 규칙: 「명세표」 한 사람 13칸 블록, 지급은 청구내역(생산직) 줄 그대로(평일 I×시급, 연장 N×1.5, 휴일 O×1.5, 휴일연장 P×2, 심야 Q×0.5, 나머지 수당 칸 값),
// 지급합계 ROUNDDOWN(-1). 공제는 「기숙사비」 시트(방 금액÷인실 — 사용자 「방금액 넣고 인원수로 나누기」)와 「선지급」 시트, 지각·조퇴×시급, 외국인 소득세 ROUND(지급합계×3.3%,-1),
// 한국인 4대보험·소득세는 손으로. 한국인 선지급 = 그 달 설·추석·여름 상여(먼저 줬다가 명세서에서 뺌: 2월 노영규 1,048,657, 7월 노영규 466,070→470,000). 실수령 ROUNDDOWN(지급−공제,-1)
let swsCache={k:'',R:null,err:'',busy:false},swsWho='',swsKorOnly=false;
const swsKey=()=>`${swB.plant}|${swB.ym}`;
function swsGet(){return((swPref().slip||{})[swsKey()])||{}}
function swsSave(fn){const p=swPref();p.slip=p.slip||{};const k=swsKey(),o=p.slip[k]=p.slip[k]||{};fn(o,p);swSavePref(p);autoSaveLater('sw')}
function swsCalcKey(){const a=JSON.parse(swSig());if(a[3]){delete a[3].slip;delete a[3].slipLab}return JSON.stringify(a)+'|'+(swB.buf?.byteLength||0)}
function swsReadRows(WS,sst){const sn=Object.keys(WS).find(n=>/^청구내역.*생산직/.test(n));if(!sn)throw new Error('청구내역서(생산직) 시트를 못 찾았습니다.');const x=WS[sn];
  const V=(c,r)=>swCellV(x,c+r,sst),N=(c,r)=>{const v=V(c,r);if(typeof v==='number')return isFinite(v)?v:0;const n=+String(v??'').replace(/[,\s]/g,'');return isFinite(n)?n:0};
  const C=['U','AA','AB','AC','AD','AE'],H={};C.forEach(c=>H[c]=String(V(c,7)??'').replace(/\s+/g,' ').trim());
  const gp=new Map((swB.genPeople||[]).map(o=>[swNorm(o.name),o])),SET=((swPref().set||{})[swB.plant])||{},rows=[];
  for(let r=8;r<=200;r++){const nm=String(V('C',r)??'').trim();if(!nm||/^(합\s*계|계|소\s*계|총\s*계)$/.test(nm))continue;const G=N('G',r);if(!G)continue;
    const k=swNorm(nm),g=gp.get(k),st=SET[k]||{},kor=!!(st.kor??g?.kor??swLocal(nm));
    rows.push({name:nm,k,dept:String(V('B',r)??'').trim(),G,kor,I:N('I',r),T:N('T',r)||G*N('I',r),M:N('M',r),N:N('N',r),O:N('O',r),P:N('P',r),Q:N('Q',r),col:Object.fromEntries(C.map(c=>[c,N(c,r)]))})}
  if(!rows.length)throw new Error('청구내역서에 사람이 없습니다.');
  /* v172: 근무표 — 원래 명세서는 근태표(요일·날짜 줄 + 그 사람 7줄 출근~기타)를 찍은 그림(카메라)을 21~30줄에 붙여 둠. 같은 칸을 근태표 시트에서 읽어 옴 */
  const strip=new Map();(swB.sheets||[]).forEach(sh=>{const xs=WS[sh.name];if(!xs)return;sh.emps.forEach(e=>{if(!e.name)return;const k=swNorm(e.name);if(strip.has(k))return;const v=[];for(let i=0;i<7;i++){const o={};sh.cols.forEach((c,d)=>{const x=swCellV(xs,xlCol(c)+(e.row+i),sst);o[d]=x==null?'':x});v.push(o)}strip.set(k,v)})});
  return{rows,H,strip}}
const swsBonCol=()=>swB.plant==='1'?'AC':'AB'; // 한국인 설·추석·여름 상여 칸 (v156과 같음)
function swsPayItems(o,H){const pl=swB.plant,Y=+swB.ym.slice(0,4),M=+swB.ym.slice(5),lab=(((swPref().slipLab||{})[pl]||{})[o.k])||{},bc=swsBonCol();
  const bonL=DG_SEOL[Y]===M?'설상여':DG_CHUSEOK[Y]===M?'추석상여':(M===7||M===8)?'여름휴가상여':'';
  const def={U:H.U||'연차수당',AA:H.AA||'나이프수당',AB:H.AB||'',AC:pl==='2'&&/^나사/.test(o.dept)?'나사수당':(H.AC||''),AD:o.kor?'교통비':'기숙사비',AE:o.kor?'상여금':'만근수당'};
  if(o.kor&&bonL)def[bc]=bonL;
  const ex=['U','AB','AD','AA','AC'].filter(c=>o.col[c]).map(c=>({c,l:lab[c]??(def[c]||c+'칸'),a:o.col[c]}));
  if(o.col.AE)ex.push({c:'AE',l:lab.AE??def.AE,a:o.col.AE,last:1});return ex}
function swsCalc(o,H){const s=swsGet()[o.k]||{},MM=swB.ym.slice(5),num=v=>v===''||v==null?0:(+v||0),has=v=>v!==''&&v!=null;
  const n=num(s.n)||1,sh=swdShares().get(o.k),per=k=>sh?(sh[k]==null?null:sh[k]):(has(s[k])?num(s[k])/n:null),ins=s.ins??o.kor;
  const P=[{l:'평일 근로시간',h:o.I,a:o.T},{l:'연장수당(H)',h:o.N,a:o.N*o.G*1.5},{l:'휴일 근로수당(H)',h:o.O,a:o.O*o.G*1.5},{l:'휴일 연장수당',h:o.P,a:o.P*o.G*2},{l:'심야수당(H)',h:o.Q,a:o.Q*o.G*0.5}];
  const ex=swsPayItems(o,H);if(has(s.xa)){const at=ex.length&&ex[ex.length-1].last?ex.length-1:ex.length;ex.splice(at,0,{c:'x',l:s.xl||'기타 지급',a:num(s.xa)})}
  const pay=slDown(P.reduce((t,x)=>t+x.a,0)+ex.reduce((t,x)=>t+x.a,0));
  const bon=o.kor?(o.col[swsBonCol()]||0):0,advAuto=!has(s.adv),advE=swaSum(o.k),adv=advE+(advAuto?bon:num(s.adv));
  const dorm=[['rent',`${MM}월 기숙사비${sh&&sh.d?`(${sh.d}입실)`:''}`],['gas',`${MM}월 가스비`],['elec',`${MM}월 전기세`],['water',swB.plant==='1'?'티비수신료':'수도세']];
  const D=[];if(ins){[['np','국민연금'],['hi','건강보험'],['ei','고용보험'],['lt','장기요양']].forEach(([k,l])=>D.push({k,l,a:num(s[k])}));dorm.forEach(([k,l])=>{if(has(s[k])&&num(s[k]))D.push({k,l,a:per(k)})})}
  else dorm.forEach(([k,l])=>D.push({k,l,a:per(k)||0}));
  D.push({k:'late',l:'지각/조퇴(H)',h:o.M,a:o.M*o.G,late:1});D.push({k:'adv',l:'선지급',a:adv,auto:advAuto&&bon>0,yel:1});
  [1,2].forEach(i=>{if(has(s['o'+i+'a']))D.push({k:'o'+i,l:s['o'+i+'l']||'기타공제',a:num(s['o'+i+'a'])})});
  const taxAuto=!has(s.tax);const pre=D.reduce((t,x)=>t+(+x.a||0),0);
  const tax=taxAuto?(ins?0:Math.round(pay*0.033/10)*10):num(s.tax);D.push({k:'tax',l:'소득세/지방소득세',a:tax,auto:taxAuto&&!ins,miss:taxAuto&&ins});
  const ded=pre+tax;return{P,ex,D,pay,ded,net:slDown(pay-ded),s,ins,bon,n,sh,advE}}
function swsTab(){const out=$('swOut'),k=swsCalcKey();
  if(swsCache.k!==k||(!swsCache.R&&!swsCache.err)){out.innerHTML='<p class="py-help">청구내역서 금액을 계산하는 중…</p>';if(!swsCache.busy){swsCache.busy=true;setTimeout(async()=>{let R=null,err='';try{if(!swRes)swRes=swCompute();const{WS,sst}=await swCalcWS();R=swsReadRows(WS,sst);R._ws={WS,sst}}catch(e){err=e.message||String(e)}swsCache={k,R,err,busy:false};if(swsIsTab(swTab)&&isSwTab())swsTab()},20)}return}
  if(swsCache.err){out.innerHTML=`<p class="py-help bad">명세서를 계산하지 못했습니다: ${esc(swsCache.err)}</p>`;return}
  if(swTab==='bill'){out.innerHTML=swBillHtml(swsCache.R);return}
  {const co=swGbCo(),ym=swB.ym;if(!gbReady(co,ym)){out.innerHTML='<p class="py-help">가불·기숙사 공제를 불러오는 중…</p>';gbLoad(co,ym).then(()=>{if(swTab==='slip'&&isSwTab()&&swB&&swB.ym===ym)swsTab()});return}}
  out.innerHTML=swsHtml(swsCache.R)}
const swsF=v=>v===''||v==null?'':slN(v);
function swsHtml(R){const S=swsGet(),X=S._||{},M=+swB.ym.slice(5),rows=R.rows,water=swB.plant==='1'?'티비수신료':'수도세';
  const inp=(o,k,v,cls='')=>`<input class="sws-in ${cls}" data-n="${esc(o.k)}" data-k="${k}" value="${esc(v==null?'':String(v))}"${/l$/.test(k)?'':' inputmode="decimal"'}>`;
  const sv=(o,k)=>{const v=(S[o.k]||{})[k];return v==null||v===''?'':(/l$/.test(k)?v:slN(v))};
  const vis=rows.filter(o=>!swsKorOnly||((S[o.k]||{}).ins??o.kor));
  const calc=new Map(rows.map(o=>[o.k,swsCalc(o,R.H)]));
  let tb;
  if(swsKorOnly){tb=`<table class="sws-ded"><thead><tr><th>이름</th><th>부서</th><th>국민연금</th><th>건강보험</th><th>고용보험</th><th>장기요양</th><th>소득세/지방소득세</th><th>상여(선지급)</th><th>기타 공제</th><th>기타 지급</th><th>실수령</th></tr></thead><tbody>${vis.map(o=>{const c=calc.get(o.k);
      return`<tr><td class="l">${esc(o.name)}</td><td>${esc(o.dept)}</td>${['np','hi','ei','lt','tax'].map(k=>`<td class="in${k==='tax'&&c.D.find(x=>x.k==='tax').miss?' miss':''}">${inp(o,k,sv(o,k))}</td>`).join('')}
        <td class="in" title="가불 합 ${slN(c.advE)} + 상여(회색). 상여 대신 다른 금액이면 넣기">${inp(o,'adv',sv(o,'adv'),'auto')}${c.D.find(x=>x.k==='adv').auto?`<span class="sws-ph">${slN(c.bon)}</span>`:''}</td>
        <td class="in two">${inp(o,'o1l',sv(o,'o1l'),'lab')}${inp(o,'o1a',sv(o,'o1a'))}</td><td class="in two">${inp(o,'xl',sv(o,'xl'),'lab')}${inp(o,'xa',sv(o,'xa'))}</td><td class="r net">${slN(c.net)}</td></tr>`}).join('')||'<tr><td colspan="11" class="c">한국인(4대보험) 직원이 없습니다.</td></tr>'}</tbody></table>`}
  else{tb=`<table class="sws-ded"><thead><tr><th>이름</th><th>부서</th><th title="4대보험 내는 사람(한국인)">4대<br>보험</th><th>방</th><th>기숙사비</th><th>가스비</th><th>전기세</th><th>${water}</th><th>선지급(가불)</th><th>기타 공제<br>(이름·금액)</th><th>기타 지급<br>(이름·금액)</th><th>실수령</th></tr></thead><tbody>${vis.map(o=>{const c=calc.get(o.k),s=S[o.k]||{},ins=s.ins??o.kor,sh=c.sh;
      const dv=k=>{const d=c.D.find(x=>x.k===k);return d&&d.a?slN(d.a):''};
      return`<tr><td class="l">${esc(o.name)}${o.kor?' <span class="sws-tag">한국인</span>':''}</td><td>${esc(o.dept)}</td><td class="c"><input type="checkbox" class="sws-in" data-n="${esc(o.k)}" data-k="ins"${ins?' checked':''}></td>
        <td class="l">${sh?esc(sh.room)+(sh.d?` <span class="sws-tag">${esc(sh.d)} 입실</span>`:''):'<span class="sws-ph0">-</span>'}</td>${['rent','gas','elec','water'].map(k=>`<td class="r">${dv(k)}</td>`).join('')}
        <td class="r">${swsAdvCell(c)}</td>
        <td class="in two">${inp(o,'o1l',sv(o,'o1l'),'lab')}${inp(o,'o1a',sv(o,'o1a'))}</td><td class="in two">${inp(o,'xl',sv(o,'xl'),'lab')}${inp(o,'xa',sv(o,'xa'))}</td><td class="r net">${slN(c.net)}</td></tr>`}).join('')}</tbody></table>`}
  const advSum=rows.reduce((t,o)=>t+(calc.get(o.k).D.find(x=>x.k==='adv').a||0),0),netSum=rows.reduce((t,o)=>t+calc.get(o.k).net,0);
  const korMiss=rows.filter(o=>{const c=calc.get(o.k);return c.ins&&c.D.find(x=>x.k==='tax').miss}).map(o=>o.name);
  const who=swsWho&&rows.some(o=>o.k===swsWho)?swsWho:'';
  return`<div class="sws-card"><div class="sws-h"><b>이달 공제</b> <span>기숙사비·공과금과 선지급은 왼쪽 급여 메뉴의 「기숙사 공제」·「가불」에서 넣은 값이 들어옵니다. 노란 칸(기타 공제·지급)만 여기서 넣어요.</span></div>
    <div class="py-bar"><label><input type="checkbox" id="swsKor"${swsKorOnly?' checked':''}> 한국인만 (4대보험·소득세 넣기)</label><span class="sws-sum">선지급 합계 <b>${slN(advSum)}</b> · 실수령 합계 <b>${slN(netSum)}</b></span></div>
    ${(()=>{const here=new Set(rows.map(o=>o.k)),lost=[...new Set([...swaList().map(x=>x.nm),...swdRooms().flatMap(r=>r.m.map(x=>x.nm))].filter(n=>!here.has(swNorm(n))))];return lost.length?`<p class="sws-warn">가불·기숙사에 넣었는데 이 명세서에 없는 이름: ${lost.map(esc).join(', ')} — 명세서(청구내역서) 이름과 같게 고쳐 주세요.</p>`:''})()}
    ${korMiss.length&&!swsKorOnly?`<p class="sws-warn">소득세를 아직 안 넣은 사람: ${korMiss.map(esc).join(', ')} — 「한국인만」에서 넣어 주세요.</p>`:''}
    <div class="sws-scroll">${tb}</div>
    <p class="sws-note">선지급 = 가불 합계 + 한국인 그 달 설·추석·여름 상여(「한국인만」에서 바꿀 수 있음). 중간에 들어온 사람도 그 달 기숙사비는 한 달 몫(선불, 원래 파일 방식)이고 이름 옆에 입실일이 붙습니다.</p></div>
  <div class="py-bar sws-bar2"><label>급여지급일 <input type="date" class="dg-in" id="swsPay" value="${esc(X.pay||'')}"></label><label>사람 <select id="swsWho"><option value="">전체 ${rows.length}명</option>${rows.map(o=>`<option value="${esc(o.k)}"${o.k===who?' selected':''}>${esc(o.name)}</option>`).join('')}</select></label><button type="button" class="ghost sm" id="swsPrint">인쇄</button><button type="button" class="primary sm" id="swsXlsx">명세서 엑셀 받기</button></div>
  <div class="sws-wrap" id="swsWrap">${rows.filter(o=>!who||o.k===who).map(o=>swsSlipHtml(o,calc.get(o.k),X.pay)).join('')}</div>`}
function swsRowsOf(c){const n=Math.max(9,5+c.ex.length,c.D.length),L=[...c.P],ex=c.ex.filter(x=>!x.last),last=c.ex.find(x=>x.last);ex.forEach(x=>L.push(x));while(L.length<n-(last?1:0))L.push(null);if(last)L.push(last);
  const D=c.D.slice(0,-1),R=[...D];while(R.length<n-1)R.push(null);R.push(c.D[c.D.length-1]);return{n,L,R}}
function swsSlipHtml(o,c,pay){const Y=+swB.ym.slice(0,4),M=swB.ym.slice(5),{L,R}=swsRowsOf(c),pd=pay?`${pay.slice(0,4)}년${pay.slice(5,7)}월${pay.slice(8,10)}일`:'';
  const left=(x,i)=>{if(!x)return'<td colspan="2"></td><td colspan="4"></td>';if(i<5)return`<td colspan="2">${esc(x.l)}</td><td colspan="2">${(+x.h||0).toFixed(i===0?0:1).replace(/^(\d+)$/,'$1')}</td><td colspan="2">${slN(x.a)}</td>`;
    return`<td colspan="2">${x.c&&x.c!=='x'?`<input class="sws-lab" data-n="${esc(o.k)}" data-c="${x.c}" value="${esc(x.l)}">`:esc(x.l)}</td><td colspan="4">${slN(x.a)}</td>`};
  const right=x=>{if(!x)return'<td colspan="2"></td><td colspan="5"></td>';if(x.late)return`<td colspan="2">${esc(x.l)}</td><td colspan="2" class="yel">${(+x.h||0).toFixed(1)}</td><td colspan="3" class="yel">${slN(x.a)}</td>`;
    return`<td colspan="2"${x.l.length>9?' class="sm"':''}>${esc(x.l)}</td><td colspan="5" class="${x.yel?'yel':''}${x.miss?' miss':''}">${x.miss?'넣어 주세요':(x.a?slN(x.a):(x.k==='tax'?'0':''))}</td>`};
  return`<div class="sws-slip"><table class="sws-t"><colgroup>${'<col>'.repeat(13)}</colgroup>
  <tr><td colspan="9" rowspan="4" class="title">급 여 지 급 명 세 서</td><td class="k">근무지</td><td colspan="3">㈜삼우당진</td></tr>
  <tr><td class="k">부서명</td><td colspan="3">${esc(o.dept)}</td></tr><tr><td class="k">성명</td><td colspan="3">${esc(o.name)}</td></tr><tr><td class="k">기본시급</td><td colspan="3">${slN(o.G)}</td></tr>
  <tr><td colspan="9" class="ym">${Y} 년  ${M}월</td><td class="k">급여지급일</td><td colspan="3">${pd}</td></tr>
  <tr><td colspan="13" class="sec">1. 실 지급액</td></tr>
  <tr><td colspan="3">지급합계</td><td colspan="3">공제합계</td><td colspan="3" class="k">실 수령액</td><td colspan="4" class="nb"></td></tr>
  <tr><td colspan="3">${slN(c.pay)}</td><td colspan="3">${slN(c.ded)}</td><td colspan="3" class="k">${slN(c.net)}</td><td colspan="4" class="nb"></td></tr>
  <tr><td colspan="13" class="sec">2. 지급내역</td></tr>
  <tr><td colspan="6" class="k">지급항목</td><td colspan="7" class="k">공제항목</td></tr>
  ${L.map((x,i)=>`<tr class="it">${left(x,i)}${right(R[i])}</tr>`).join('')}
  </table>${swsStripHtml(o)}<div class="sws-foot"><div><b>노고에 대단히 감사드립니다.</b><br>${pay?`${pay.slice(0,4)} 년 ${pay.slice(5,7)} 월 ${pay.slice(8,10)} 일`:''}</div><img src="erp-sign-logo-zion.png" alt=""></div></div>`}
function swsDays(){const Y=+swB.ym.slice(0,4),M=+swB.ym.slice(5),last=new Date(Y,M,0).getDate(),hol=swHolSet(),W='일월화수목금토',out=[];for(let d=1;d<=31;d++){if(d>last){out.push(null);continue}const w=new Date(Y,M-1,d).getDay(),ymd=`${swB.ym}-${String(d).padStart(2,'0')}`;out.push({d,w:W[w],k:w===6&&!hol.has(ymd)?'sat':(w===0||hol.has(ymd))?'sun':''})}return out}
const SWS_SL=['출근','잔업','특근','특근잔업','야간','지각,조퇴 외','기타'];
const swsCellTxt=v=>v===''||v==null||v===0?'':typeof v==='number'?String(+v.toFixed(2)):String(v);
function swsStripHtml(o){const v=swsCache.R?.strip?.get(o.k);if(!v)return'';const D=swsDays();
  return`<table class="sws-days"><colgroup><col class="lb">${D.map(()=>'<col>').join('')}</colgroup><tr class="hd"><th>요일</th>${D.map(x=>x?`<td class="${x.k}">${x.w}</td>`:'<td class="no"></td>').join('')}</tr><tr class="hd"><th>날짜</th>${D.map(x=>x?`<td class="${x.k}">${x.d}</td>`:'<td class="no"></td>').join('')}</tr>
  ${SWS_SL.map((l,i)=>`<tr><th>${l}</th>${D.map(x=>x?`<td class="${x.k}">${esc(swsCellTxt(v[i][x.d]))}</td>`:'<td class="no"></td>').join('')}</tr>`).join('')}</table>`}
function swsStripPng(o){const v=swsCache.R?.strip?.get(o.k);if(!v)return null;const D=swsDays(),k=3,Wd=930*k,lw=70*k,cw=(Wd-lw)/31,rh=19*k,Hd=rh*9,cv=document.createElement('canvas');cv.width=Wd;cv.height=Hd;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,Wd,Hd);g.textAlign='center';g.textBaseline='middle';
  const lab=['요일','날짜',...SWS_SL];for(let r=0;r<9;r++){g.fillStyle=r<2?'#ccecff':'#fff';g.fillRect(0,r*rh,lw,rh);g.fillStyle='#000';g.font=`${9*k}px "Malgun Gothic",sans-serif`;g.fillText(lab[r],lw/2,r*rh+rh/2);
    D.forEach((x,i)=>{const X0=lw+i*cw;if(!x){g.fillStyle='#f1f5f9';g.fillRect(X0,r*rh,cw,rh);return}if(x.k){g.fillStyle=x.k==='sat'?'#dce6f1':'#fce4d6';g.fillRect(X0,r*rh,cw,rh)}const t=r===0?x.w:r===1?String(x.d):swsCellTxt(v[r-2][x.d]);if(!t)return;g.fillStyle=x.k==='sun'&&r<3?'#e00':'#000';g.font=`${r<2?'bold ':''}${8.5*k}px "Malgun Gothic",sans-serif`;g.fillText(t,X0+cw/2,r*rh+rh/2)})}
  g.strokeStyle='#777';g.lineWidth=1;for(let r=0;r<=9;r++){g.beginPath();g.moveTo(0,r*rh);g.lineTo(Wd,r*rh);g.stroke()}for(let i=0;i<=32;i++){const X0=i===0?0.5:lw+(i-1)*cw;g.beginPath();g.moveTo(X0,0);g.lineTo(X0,Hd);g.stroke()}return{url:cv.toDataURL('image/png'),w:930,h:19*9}}
function swsRefocus(fn){const a=document.activeElement,f=a&&a.dataset&&a.dataset.n!=null?[a.dataset.n,a.dataset.k||'',a.dataset.c||'',a.classList.contains('sws-lab')]:null;fn();if(f){const el=[...document.querySelectorAll('#swOut [data-n]')].find(x=>x.dataset.n===f[0]&&(x.dataset.k||'')===f[1]&&(x.dataset.c||'')===f[2]&&x.classList.contains('sws-lab')===f[3]);if(el){el.focus();try{el.select()}catch(e){}}}}
$('swView').addEventListener('change',e=>{const t=e.target;if(!swB||swTab!=='slip')return;
  if(t.classList.contains('sws-in')){const nk=t.dataset.n,key=t.dataset.k;swsSave(o=>{const s=o[nk]=o[nk]||{};if(t.type==='checkbox')s[key]=t.checked;else{const raw=t.value.trim(),v=raw.replace(/,/g,'');if(v==='')delete s[key];else s[key]=/l$/.test(key)?raw:(isFinite(+v)?+v:v)}});swsRefocus(swsTab);return}
  if(t.classList.contains('sws-lab')){const p=swPref();p.slipLab=p.slipLab||{};const P=p.slipLab[swB.plant]=p.slipLab[swB.plant]||{},o=P[t.dataset.n]=P[t.dataset.n]||{},v=t.value.trim();if(v)o[t.dataset.c]=v;else delete o[t.dataset.c];swSavePref(p);autoSaveLater('sw');swsRefocus(swsTab);return}
  if(t.id==='swsPay'){swsSave(o=>{o._=o._||{};o._.pay=t.value});swsTab();return}
  if(t.id==='swsWho'){swsWho=t.value;swsTab();return}
  if(t.id==='swsKor'){swsKorOnly=t.checked;swsTab();return}});
$('swView').addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||!swB||swTab!=='slip')return;
  if(t.id==='swsPrint'){slipPrint($('swsWrap'),`삼우${swB.plant}공장 ${swB.ym.slice(5)}월 급여명세서${slipWho($('swsWho'))}`);return}
  if(t.id==='swsXlsx'){if(!swsCache.R)return;t.disabled=true;try{await swsExcel(swsCache.R)}catch(er){alert('엑셀을 만들지 못했습니다: '+(er.message||er))}finally{t.disabled=false}return}
});
async function swsExcel(R){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');const S=swsGet(),pay=(S._||{}).pay||'',Y=+swB.ym.slice(0,4),MM=swB.ym.slice(5),M=+MM;
  const rows=R.rows.filter(o=>!swsWho||o.k===swsWho),wb=new ExcelJS.Workbook(),ws=wb.addWorksheet('명세표',{views:[{showGridLines:false}]});
  ws.pageSetup={paperSize:9,orientation:'landscape',fitToPage:false,scale:88,horizontalCentered:true,margins:{left:0.4,right:0.4,top:0.3,bottom:0.2,header:0.1,footer:0.1}};
  ws.columns=Array.from({length:13},(_,k)=>({width:k===9?10:9}));let logo=null;try{logo=wb.addImage({buffer:await (await fetch('erp-sign-logo-zion.png')).arrayBuffer(),extension:'png'})}catch(e){}
  const F=(sz=10,b=false)=>({name:'맑은 고딕',size:sz,bold:b}),T={style:'thin'},MD={style:'medium'},CEN={horizontal:'center',vertical:'middle'},MON='#,##0',YEL={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF00'}};
  let r0=1,most=34;
  rows.forEach((o,pi)=>{const c=swsCalc(o,R.H),{n,L,R:RR}=swsRowsOf(c),r=k=>r0+k,mg=(a,b,k1,k2)=>ws.mergeCells(r(k1),a,r(k2??k1),b),put=(k,col,v,o2={})=>{const cl=ws.getCell(r(k),col);cl.value=v;cl.font=o2.font||F();cl.alignment=CEN;if(o2.fmt)cl.numFmt=o2.fmt;if(o2.fill)cl.fill=o2.fill;return cl};
    const box=(k1,k2,c1,c2)=>{for(let k=k1;k<=k2;k++)for(let cc=c1;cc<=c2;cc++){const cl=ws.getCell(r(k),cc);cl.border={left:T,right:T,top:T,bottom:T}}};
    for(let k=0;k<n+26;k++)ws.getRow(r(k)).height=k===0?8:16.5;
    mg(1,9,1,4);put(1,1,'급 여 지 급 명 세 서',{font:F(24,true)});box(1,5,1,13);
    [['근무지','㈜삼우당진'],['부서명',o.dept],['성명',o.name],['기본시급',o.G]].forEach(([a,b],j)=>{put(1+j,10,a,{font:F(10,true)});mg(11,13,1+j);put(1+j,11,b,{fmt:MON})});
    mg(1,9,5);put(5,1,`${Y} 년  ${MM}월`,{font:F(12,true)});put(5,10,'급여지급일',{font:F(10,true)});mg(11,13,5);put(5,11,pay?`${pay.slice(0,4)}년${pay.slice(5,7)}월${pay.slice(8,10)}일`:'');
    put(6,1,'1. 실 지급액',{font:F(10,true)}).alignment={horizontal:'left',vertical:'middle'};
    [[1,'지급합계',c.pay],[4,'공제합계',c.ded],[7,'실 수령액',c.net]].forEach(([a,t,v],j)=>{mg(a,a+2,7);mg(a,a+2,8);put(7,a,t,{font:F(10,j===2)});put(8,a,Math.round(v),{fmt:MON,font:F(10,j===2)})});box(7,8,1,9);
    put(9,1,'2. 지급내역',{font:F(10,true)}).alignment={horizontal:'left',vertical:'middle'};
    mg(1,6,10);mg(7,13,10);put(10,1,'지급항목',{font:F(10,true)});put(10,7,'공제항목',{font:F(10,true)});
    L.forEach((x,i)=>{const k=11+i;mg(1,2,k);if(x)put(k,1,x.l);if(i<5){mg(3,4,k);mg(5,6,k);if(x){put(k,3,+x.h||0,{fmt:i===0?'0':'0.0'});put(k,5,Math.round(x.a),{fmt:MON})}}else{mg(3,6,k);if(x)put(k,3,Math.round(x.a),{fmt:MON})}
      const y=RR[i];mg(7,8,k);if(y)put(k,7,y.l).alignment={...CEN,shrinkToFit:true};if(y&&y.late){mg(9,10,k);mg(11,13,k);put(k,9,+y.h||0,{fmt:'0.0',fill:YEL});put(k,11,Math.round(y.a),{fmt:MON,fill:YEL});[10,12,13].forEach(cc=>ws.getCell(r(k),cc).fill=YEL)}
      else{mg(9,13,k);if(y){put(k,9,y.a?Math.round(y.a):(y.k==='tax'?0:null),{fmt:MON,fill:y.yel?YEL:undefined});if(y.yel)[10,11,12,13].forEach(cc=>ws.getCell(r(k),cc).fill=YEL)}}});
    box(10,10+n,1,13);
    for(let k=1;k<=5;k++){ws.getCell(r(k),1).border={...ws.getCell(r(k),1).border,left:MD}}
    let sh=0;try{const im=swsStripPng(o);if(im){const id=wb.addImage({base64:im.url,extension:'png'});ws.addImage(id,{tl:{col:0,row:r(11+n)-1+.3},br:{col:13,row:r(11+n)-1+.3+im.h*.95/22}});sh=Math.ceil(im.h/22)+1}}catch(e){}
    const fk=12+n+sh;mg(4,8,fk);put(fk,4,'노고에 대단히 감사드립니다.',{font:F(11,true)});mg(4,8,fk+1);put(fk+1,4,pay?`${pay.slice(0,4)} 년 ${pay.slice(5,7)} 월 ${pay.slice(8,10)} 일`:'');
    if(logo!=null)ws.addImage(logo,{tl:{col:8.6,row:r(fk)-1},ext:{width:70,height:68}});
    most=Math.max(most,fk+4);r0=r(fk+4);if(pi<rows.length-1)ws.getRow(r0-1).addPageBreak()});
  ws.pageSetup.printArea=`A1:M${r0-1}`;ws.pageSetup.scale=Math.min(88,Math.floor(19500/(most*5.82))); // 줄이 많은 달도 한 사람이 한 장(높이 195mm)을 안 넘게
  /* v172: 선지급 시트 = 가불 건별 + 한국인 상여, 기숙사비 시트 = 사람별 몫(왼쪽) + 방별 금액(오른쪽) */
  const s1=wb.addWorksheet('선지급');s1.columns=[{header:'성명',width:14},{header:'선지급',width:14},{header:'날짜',width:12},{header:'메모',width:20}];const nmOf=new Map(R.rows.map(o=>[o.k,o.name]));
  swaList().forEach(x=>{const rw=s1.addRow([nmOf.get(x.k)||x.nm||x.k,+x.a||0,x.d||'',x.m||'']);rw.getCell(2).numFmt=MON});
  R.rows.forEach(o=>{const c=swsCalc(o,R.H),extra=(c.D.find(x=>x.k==='adv').a||0)-c.advE;if(extra){const rw=s1.addRow([o.name,extra,'',c.s.adv!=null&&c.s.adv!==''?'직접 넣음':'상여']);rw.getCell(2).numFmt=MON}});
  const sr=s1.rowCount;if(sr>1){const t=s1.addRow(['합계',{formula:`SUM(B2:B${sr})`,result:R.rows.reduce((t,o)=>t+(swsCalc(o,R.H).D.find(x=>x.k==='adv').a||0),0)}]);t.font={bold:true};t.getCell(2).numFmt=MON}
  const s2=wb.addWorksheet('기숙사비'),w4=swB.plant==='1'?'티비수신료':'수도세',KK=['rent','gas','elec','water'];s2.columns=[{header:'No',width:5},{header:'부서명',width:10},{header:'성명',width:12},{header:'기숙사비',width:11},{header:'가스비',width:10},{header:'전기세',width:10},{header:w4,width:10},{header:'',width:3},{header:'방',width:14},{header:'사는 사람',width:30},{header:'인원',width:6},{header:'방 기숙사비',width:12},{header:'방 가스비',width:11},{header:'방 전기세',width:11},{header:'방 '+w4,width:11}];
  let no=0;R.rows.forEach(o=>{const c=swsCalc(o,R.H),v=KK.map(k=>{const d=c.D.find(x=>x.k===k);return d&&d.a?d.a:null});if(!v.some(x=>x))return;no++;const rw=s2.getRow(no+1);[no,o.dept,c.sh?`${o.name}${c.sh.d?`(${c.sh.d}입실)`:''}`:o.name,...v].forEach((x,q)=>{const cl=rw.getCell(q+1);cl.value=x;if(q>=3)cl.numFmt=MON})});
  swdRooms().forEach((rm,q)=>{const rw=s2.getRow(q+2),mem=rm.m.map(m=>(nmOf.get(m.k)||m.k)+(m.d?`(${m.d}입실)`:''));[rm.nm,mem.join(', '),(+rm.n||0)>0?+rm.n:rm.m.length,...KK.map(k=>rm[k]===''||rm[k]==null?null:+rm[k])].forEach((x,z)=>{const cl=rw.getCell(9+z);cl.value=x;if(z>=3)cl.numFmt=MON})});
  const buf=await wb.xlsx.writeBuffer(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  a.download=`${MM}월 삼우${swB.plant}공장 급여명세서${rows.length===1?'_'+rows[0].name:''}.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
/* v181→v182: 급여 메뉴 「가불」·「기숙사 공제」 탭 (모든 회사).
   저장 = erp_pay_months site '공제·회사'(예 '공제·세원'), ym = 급여 달(공제월), data = {adv:[{id,d,nm,a,m,bank,acct,acm,ded}], rooms:[{id,nm,n,rent,gas,elec,water,mg,stay,m:[{nm,d}]}], pp:{이름:{nm,rent,gas,elec,water,mg,stay}}} (DB 변경 없음)
   원본 확인: 세원 명세표 공제 = 선지급만(기숙사 칸 없음) / 삼우 = 「선지급」「기숙사비」 시트 / 대한전선 = 「07월 관리비」(지난달분, 방÷같은 방 인원)·「숙소이용료」
   v182(사용자 12-03): 가불은 「가불대장 26년 1월이후.xlsx」(시트 「가불」, 제목 「가불자 명단」) 모양으로 입력·엑셀 넣기/받기, 이름 넣으면 전에 받은 계좌 자동. 업체 「삼일」 = 석문.
   기숙사는 「기숙사 인원현황」 월 시트처럼 화면에 방마다 기입(엑셀 올리기 아님, 사용자 12-03), 당진 3회사 한 표. 방 월세는 지난달 것 이어감, 가스·전기·수도만 매달. 사람별 표 붙여넣기(「No 부서명 성명 기숙사비 가스비 전기세 수도세」)는 보조 */
const GB_ADV_CO=COMPANIES,GB_DORM_CO=['삼우1공장','삼우2공장','석문','대한전선'];
const GB_SHORT={'삼우1공장':'삼우1','삼우2공장':'삼우2'},GB_FROM={'삼우1':'삼우1공장','삼우2':'삼우2공장','삼일':'석문','삼우1공장':'삼우1공장','삼우2공장':'삼우2공장'};
let gbYmAuto='',gbPick='',gbDjF='전체',gbCo='',gbAdvCo='전체',gbYm='',gbMem={},gbBusy={},gbErr={},gbDirty=new Set(),gbTimer=null,gbAllAt=0,gbAuto={};
const gbSite=co=>'공제·'+co,gbKey=(co,ym)=>co+'|'+ym,gbId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,6);
function gbIsTab(t){return t==='가불'||t==='기숙사비'}
function gbPrevYm(ym){const Y=+ym.slice(0,4),M=+ym.slice(5);return M===1?`${Y-1}-12`:`${Y}-${String(M-1).padStart(2,'0')}`}
/* 처음 열리는 달: 가불 = 이번 달. 기숙사 공제 = 1~9일은 지난달, 10일부터 이번 달 (v263, 사용자 12-28) */
function gbDefYm(){const d=today();if(currentTab==='가불'||d.getDate()>=10)return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;return gbPrevYm(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`)}
function gbNorm(d){d=d||{};d.adv=d.adv||[];d.rooms=d.rooms||[];d.pp=d.pp||{};d.rr=d.rr||{};return d}
function gbReady(co,ym){return !!gbMem[gbKey(co,ym)]&&(!GB_DJ.includes(co)||!!gbMem[gbKey(GB_DJK,ym)])}
function gbData(co,ym){return gbMem[gbKey(co,ym)]||gbNorm({})}
function gbErrText(e){return /erp_pay_months|relation|schema cache|does not exist/i.test(e.message||'')?'저장 표가 아직 없습니다':('불러오지 못했습니다: '+(e.message||e))}
function gbLoad(co,ym,force){return GB_DJ.includes(co)?Promise.all([gbLoad1(co,ym,force),gbLoad1(GB_DJK,ym,force)]).then(a=>a[0]):gbLoad1(co,ym,force)}
async function gbLoad1(co,ym,force){const k=gbKey(co,ym);if(gbMem[k]&&!force)return gbMem[k];if(gbBusy[k])return gbBusy[k];
  gbBusy[k]=(async()=>{let d=null;try{const {data,error}=await sb.from('erp_pay_months').select('data').eq('site',gbSite(co)).eq('ym',ym).maybeSingle();if(error)throw error;d=data?.data||null;delete gbErr[k]}catch(e){gbErr[k]=gbErrText(e)}
    d=gbNorm(d);
    /* v172 때 삼우 근태표 안 탭에 넣은 것(이 기기)이 있으면 처음 한 번 옮겨 옴 */
    const m=/^삼우([12])공장$/.exec(co);if(m&&!d.adv.length&&!d.rooms.length){const o=((swPref().slip||{})[`${m[1]}|${ym}`])||{};
      if((o._a||[]).length)d.adv=o._a.map(x=>({id:x.id||gbId(),d:x.d||'',nm:x.nm||x.k,a:+x.a||0,m:x.m||''}));
      if((o._r||[]).length)d.rooms=o._r.map(r=>({id:r.id||gbId(),nm:r.nm||'',n:r.n??'',rent:r.rent??'',gas:r.gas??'',elec:r.elec??'',water:r.water??'',m:(r.m||[]).map(x=>({nm:x.nm||x.k,d:x.d||''}))}));
      if(d.adv.length||d.rooms.length)gbDirty.add(k)}
    if(co===GB_DH)gbDhFix(d);if(!gbMem[k])gbMem[k]=d;delete gbBusy[k];if(gbDirty.has(k))gbSaveLater();return gbMem[k]})();return gbBusy[k]}
/* 가불 기록 전체(모든 회사·모든 달) — 계좌 자동 기입·엑셀 받기에 씀 */
async function gbLoadAll(force){if(!force&&Date.now()-gbAllAt<60000)return;try{const {data,error}=await sb.from('erp_pay_months').select('site,ym,data').like('site','공제·%');if(error)throw error;
  (Array.isArray(data)?data:[]).forEach(r=>{const co=String(r.site||'').replace(/^공제·/,''),k=gbKey(co,r.ym);if(!gbDirty.has(k)){gbMem[k]=gbNorm(r.data);if(co===GB_DH)gbDhFix(gbMem[k])}});gbAllAt=Date.now()}catch(e){gbMsg(gbErrText(e),true)}}
function gbSave(co,ym,fn){const k=gbKey(co,ym),d=gbMem[k]=gbData(co,ym);fn(d);gbDirty.add(k);gbSaveLater()}
function gbSaveLater(){clearTimeout(gbTimer);if(gbMsgPlain())gbMsg('저장 중…');gbTimer=setTimeout(gbFlush,700)}
async function gbFlush(){const ks=[...gbDirty];gbDirty.clear();let bad='';
  for(const k of ks){const i=k.lastIndexOf('|'),co=k.slice(0,i),ym=k.slice(i+1),d=gbMem[k];if(!d)continue;
    try{const {error}=await sb.from('erp_pay_months').upsert({site:gbSite(co),ym,data:{adv:d.adv,rooms:d.rooms,pp:d.pp,rr:d.rr||{}},saved_by:myAccount?.name||null,saved_at:new Date().toISOString()},{onConflict:'site,ym'});if(error)throw error}
    catch(e){bad=e.message||String(e);gbDirty.add(k)}}
  if(bad||gbMsgPlain())gbMsg(bad?'저장 못 함: '+bad:'저장됨 ✓',!!bad)}
/* 넣기 결과 같은 안내는 「저장됨」으로 덮지 않음 */
function gbMsgPlain(){const t=$('gbMsg')?.textContent||'';return !t||/^저장/.test(t)}
function gbMsg(t,bad){const m=$('gbMsg');if(!m)return;m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
const gbYmEnd=ym=>`${ym}-${String(new Date(+ym.slice(0,4),+ym.slice(5),0).getDate()).padStart(2,'0')}`;
function gbEmpIn(e,ym){return (!e.hire_date||e.hire_date<=gbYmEnd(ym))&&(!e.termination_date||e.termination_date>=`${ym}-01`)}
function gbPeople(co,ym){return employees.filter(e=>siteOf(e)===co&&gbEmpIn(e,ym)).map(e=>({nm:String(e.name||'').trim(),dept:e.department||'',e})).filter(x=>x.nm).sort((p,q)=>p.nm.localeCompare(q.nm,'ko'))}
function gbEmpOf(name,ym,cos){const k=swNorm(name),L=employees.filter(e=>swNorm(e.name)===k&&(!cos||cos.includes(siteOf(e))));return L.find(e=>gbEmpIn(e,ym))||L.find(e=>!isTerminated(e))||L[0]||null}
/* ---------- 명세서에서 쓰는 값 ---------- */
function gbAdvSum(co,ym,name){const k=swNorm(name);return gbData(co,ym).adv.reduce((t,x)=>t+(swNorm(x.nm)===k?(+x.a||0):0),0)}
function gbRoomN(r){return(+r.n||0)>0?+r.n:r.m.length}
/* v260(사용자 12-28): 대한전선 = 지원비(방마다 5만)·가스비·지난달 관리비. 사람 몫 = (가스비 + 관리비 − 지원비) ÷ 인실.
   예외 방은 「비율로」를 눌러 사람마다 비율(방의 wt=1, 사람의 w)을 넣음 → 비율대로. 지원비가 더 크면 0원.
   예전 「숙소이용료」(stay)에 넣은 값은 가스비(gas) 칸으로 보여 줌 */
const GB_DH='대한전선',GB_SUP=50000,gbHas=v=>v!==''&&v!=null;
function gbDhFix(d){const mv=o=>{if(gbHas(o.stay)&&!gbHas(o.gas)){o.gas=o.stay;delete o.stay}};d.rooms.forEach(r=>{mv(r);if(!gbHas(r.sup))r.sup=GB_SUP});Object.values(d.pp).forEach(mv);return d}
const gbWtOk=r=>!!r.wt&&r.m.length>0&&r.m.every(x=>+x.w>0);
/* 이 방에서 x가 내는 비율(1 = 방 전체) */
function gbPart(r,x){if(gbWtOk(r))return +x.w/r.m.reduce((t,y)=>t+ +y.w,0);const n=gbRoomN(r);return n?1/n:0}
const GB_KS=['rent','gas','elec','water','mg','stay','net'];/* net = 대한전선 명세서 금액(지원비 빼고 나눈 본인 몫 하나) */
function gbShares(co,ym){const m=new Map(),st=gbDormCo(co),num=v=>v===''||v==null?null:(+v||0);let D=gbData(st,ym),rooms=D.rooms,pp=D.pp||{},mine=x=>st!==GB_DJK||(x.co||'')===co;
  /* 당진 표가 아직 비었으면 예전(v181) 회사별로 넣은 값 */
  if(st===GB_DJK&&!rooms.length&&!Object.keys(pp).length){const C=gbData(co,ym);rooms=C.rooms;pp=C.pp||{};mine=()=>true}
  rooms.forEach(r=>{const n=gbRoomN(r);if(!r.m.length||!n)return;r.m.forEach(x=>{if(!mine(x))return;const k=swNorm(x.nm);if(m.has(k))return;const o={room:gbRN(r)||'방',d:x.d||'',nm:x.nm};const q=gbPart(r,x);GB_KS.forEach(f=>{const v=num(gbRoomVal(r,f));o[f]=v==null?null:v*q});if(st===GB_DH)o.sup=(+r.sup||0)*q;m.set(k,o)})});
  Object.entries(pp).forEach(([k,p])=>{if(!mine(p))return;const o=m.get(k)||{room:'',d:'',nm:p.nm};GB_KS.forEach(f=>{if(p[f]!==undefined&&p[f]!=='')o[f]=num(p[f])});o.pp=1;m.set(k,o)});
  if(st===GB_DH)m.forEach(o=>{const g=(o.gas||0)+(o.mg||0);o.sup=-Math.min(o.sup||0,Math.max(0,g))||0;if(o.net==null)o.net=g+o.sup});/* 명세서에는 net만 (사용자 12-28: 지원비는 안 보이게). 화면에서 고친 금액이 있으면 그 값 */return m}
/* ---------- 화면 공통 ---------- */
function gbCos(){const L=currentTab==='가불'?GB_ADV_CO:GB_DORM_CO,ok=c=>lockedSite?lockedSite===c:currentCompany==='전체'?pickOk(c):currentCompany===c;return L.filter(ok)}
function renderGbView(){if(!gbIsTab(currentTab))return;showErpView('gbView');show($('addBtn'),false);const cos=gbCos(),adv=currentTab==='가불';if(!gbYm||gbYm===gbYmAuto)gbYm=gbYmAuto=gbDefYm();/* 직접 고른 달은 그대로 */
  $('gbTitle').textContent=adv?'가불':'기숙사 공제';
  $('gbDesc').textContent=adv?'원래 「가불대장」처럼 한 줄씩 넣습니다. 이름을 넣으면 전에 가불 받았던 계좌가 자동으로 들어가고, 공제월에 맞춰 그 회사 급여명세서 「선지급」에 들어갑니다.':'「기숙사 인원현황」처럼 방마다 인실·월세·전기세·가스비를 넣으면 ÷인실 해서 사람마다 자기 회사 명세서 공제로 들어갑니다. 방·사람·월세는 지난달 것을 이어 받아요.';
  if(adv){if(gbAdvCo!=='전체'&&!cos.includes(gbAdvCo))gbAdvCo='전체';
    $('gbBar').innerHTML=`<span class="gb-cos">${(cos.length>1?['전체',...cos]:cos).map(c=>`<button type="button" class="gb-co${c===gbAdvCo||(cos.length===1&&c===cos[0])?' on':''}" data-co="${esc(c)}">${esc(c)}</button>`).join('')}</span><label>공제월 <input type="month" id="gbYm" value="${esc(gbYm)}"></label><span class="gb-sp"></span><button type="button" class="ghost sm" id="gbImp">가불대장 엑셀 넣기</button><input type="file" id="gbImpF" accept=".xlsx" hidden><button type="button" class="primary sm" id="gbExp">가불대장 엑셀 받기</button>`;
    if(cos.length===1)gbAdvCo=cos[0];
    const out=$('gbOut');if(!cos.length){out.innerHTML='<p class="py-help">가불을 넣을 회사가 없습니다.</p>';return}
    if(!gbAllAt){out.innerHTML='<p class="py-help">가불 기록을 불러오는 중…</p>';gbLoadAll().then(()=>{if(!gbAllAt)gbAllAt=1;if(currentTab==='가불')renderGbView()});return}
    out.innerHTML=gbAdvHtml(cos);return}
  const sts=[];if(cos.some(c=>GB_DJ.includes(c)))sts.push([GB_DJK,'당진 (삼우1·삼우2·석문)']);if(cos.includes('대한전선'))sts.push(['대한전선','대한전선']);if(!sts.some(x=>x[0]===gbCo))gbCo=sts[0]?.[0]||'';
  $('gbBar').innerHTML=`<span class="gb-cos">${sts.map(([c,l])=>`<button type="button" class="gb-co${c===gbCo?' on':''}" data-co="${esc(c)}">${esc(l)}</button>`).join('')}</span><label>급여 달 <input type="month" id="gbYm" value="${esc(gbYm)}"></label>`;
  const out=$('gbOut');if(!gbCo){out.innerHTML='<p class="py-help">기숙사 공제는 삼우·석문·대한전선에만 있어요(세원 명세서에는 기숙사 칸이 없습니다).</p>';return}
  const st=gbCo,ym=gbYm,k=gbKey(st,ym),need=[[st,ym],[st,gbPrevYm(ym)],...(st===GB_DJK?GB_DJ.map(c=>[c,ym]):[])];
  if(need.some(([c,y])=>!gbMem[gbKey(c,y)])){out.innerHTML='<p class="py-help">불러오는 중…</p>';Promise.all(need.map(([c,y])=>gbLoad1(c,y))).then(()=>{gbInitRooms(st,ym);if(gbIsTab(currentTab)&&gbCo===st&&gbYm===ym)renderGbView()});return}
  if(gbErr[k])gbMsg(gbErr[k],true);out.innerHTML=gbDormHtml()}
/* ---------- 가불 ---------- */
let gbNew={nm:'',co:'',d:'',a:'',bank:'',acct:'',acm:'',ym:'',m:'',auto:''};
function gbAcctOf(name){const k=swNorm(name);let best=null;Object.entries(gbMem).forEach(([key,D])=>{const ym=key.slice(key.lastIndexOf('|')+1);(D.adv||[]).forEach(x=>{if(swNorm(x.nm)!==k||!String(x.acct||'').trim())return;const s=(x.d||ym+'-00')+'|'+ym;if(!best||s>best.s)best={s,bank:x.bank||'',acct:x.acct,acm:x.acm||''}})});
  if(best)return{...best,from:'가불'};const e=gbEmpOf(name,gbYm);if(e&&String(e.account_no||'').trim())return{bank:e.bank||'',acct:e.account_no,acm:'',from:'직원'};return null}
function gbAdvRows(cos){const ym=gbYm,list=[];(gbAdvCo==='전체'?cos:[gbAdvCo]).forEach(co=>gbData(co,ym).adv.forEach((x,i)=>list.push({...x,co,i})));
  Object.keys(gbMem).forEach(key=>{const i=key.lastIndexOf('|'),co=key.slice(0,i);if(key.slice(i+1)!==ym||GB_ADV_CO.includes(co)||gbAdvCo!=='전체')return;gbMem[key].adv.forEach((x,j)=>list.push({...x,co,i:j}))});
  return list.sort((a,b)=>(a.d||'').localeCompare(b.d||'')||a.co.localeCompare(b.co)||a.i-b.i)}
function gbAdvHtml(cos){const ym=gbYm,M=+ym.slice(5),rows=gbAdvRows(cos),tot=rows.reduce((t,x)=>t+(+x.a||0),0),N=gbNew;
  const nl=new Map();cos.forEach(co=>gbPeople(co,ym).forEach(p=>nl.set(p.nm,co)));
  const coOpt=c=>[...cos].map(x=>`<option value="${esc(x)}"${x===c?' selected':''}>${esc(GB_SHORT[x]||x)}</option>`).join('');
  const ymOpt=v=>{const Y=+(v||ym).slice(0,4),o=[];for(let m=1;m<=12;m++){const y=`${Y}-${String(m).padStart(2,'0')}`;o.push(`<option value="${y}"${y===v?' selected':''}>${String(m).padStart(2,'0')}월 급여</option>`)}return o.join('')};
  const by=new Map();rows.forEach(x=>{const o=by.get(x.co)||{n:0,a:0};o.n++;o.a+=+x.a||0;by.set(x.co,o)});
  const ein=(x,f,cls='')=>`<input class="gb-e ${cls}" data-co="${esc(x.co)}" data-id="${x.id}" data-f="${f}" value="${esc(f==='a'?slN(+x.a||0):(x[f]||''))}"${f==='a'?' inputmode="decimal"':''}>`;
  return`<div class="sws-card gb-led"><div class="sws-scroll"><table class="sws-ded gb-t"><thead><tr><th>성명</th><th>업체</th><th>지급일</th><th>가불금</th><th colspan="3">급여계좌번호</th><th>구분</th><th>공제월</th><th>비고</th><th></th></tr></thead><tbody>
    <tr class="gb-new"><td class="in"><input id="gbNnm" list="gbNL" value="${esc(N.nm)}" placeholder="이름"><datalist id="gbNL">${[...nl.keys()].map(n=>`<option value="${esc(n)}">${esc(GB_SHORT[nl.get(n)]||nl.get(n))}</option>`).join('')}</datalist></td>
      <td class="in"><select id="gbNco"><option value="">업체</option>${coOpt(N.co||(gbAdvCo!=='전체'?gbAdvCo:''))}</select></td><td class="in"><input type="date" id="gbNd" value="${esc(N.d||localDateKey(today()))}"></td>
      <td class="in"><input id="gbNa" inputmode="decimal" value="${esc(N.a)}" placeholder="금액" class="r"></td>
      <td class="in${N.auto?' auto':''}"><input id="gbNbank" value="${esc(N.bank)}" placeholder="은행"></td><td class="in${N.auto?' auto':''}"><input id="gbNacct" value="${esc(N.acct)}" placeholder="계좌번호"></td><td class="in${N.auto&&N.acm?' auto':''}"><input id="gbNacm" value="${esc(N.acm)}" placeholder="예: 누구 계좌"></td>
      <td></td><td class="in"><select id="gbNym">${ymOpt(N.ym||(N.d||localDateKey(today())).slice(0,7))}</select></td><td class="in"><input id="gbNm" value="${esc(N.m)}"></td><td><button type="button" class="primary sm" id="gbAdd">넣기</button></td></tr>
    ${rows.map(x=>`<tr${(GB_ADV_CO.includes(x.co)?gbEmpOf(x.nm,ym,[x.co]):1)?'':' class="miss" title="이 회사 직원 목록에 없는 이름 — 명세서 이름과 같은지 확인"'}><td class="l">${ein(x,'nm')}</td><td>${esc(GB_SHORT[x.co]||x.co)}</td><td>${ein(x,'d')}</td><td class="r red">${ein(x,'a','r')}</td><td>${ein(x,'bank')}</td><td>${ein(x,'acct')}</td><td>${ein(x,'acm')}</td>
      <td><button type="button" class="gb-ded${x.ded?' on':''}" data-co="${esc(x.co)}" data-id="${x.id}" title="급여에서 뺐으면 눌러서 「공제」 표시">${x.ded?'공제':''}</button></td><td>${String(M).padStart(2,'0')}월 급여</td><td>${ein(x,'m')}</td><td><button type="button" class="swa-del" data-co="${esc(x.co)}" data-id="${x.id}">지우기</button></td></tr>`).join('')||`<tr><td colspan="11">${M}월 급여에서 뺄 가불이 아직 없습니다.</td></tr>`}</tbody>
    <tfoot><tr><td class="l" colspan="3">${M}월 급여 합계 ${rows.length}건${by.size>1?' · '+[...by].map(([c,o])=>`${esc(GB_SHORT[c]||c)} ${slN(o.a)}`).join(' · '):''}</td><td class="r red">${slN(tot)}</td><td colspan="7"></td></tr></tfoot></table></div>
    <p class="sws-note">초록 칸 = 이름을 넣어서 전에 가불 받았던 계좌(없으면 직원 정보의 은행·계좌)가 자동으로 들어간 것. 고쳐도 됩니다. 「구분」을 누르면 노란 「공제」(급여에서 뺐다는 표시).<br>세원·삼우·석문은 공제월 급여명세서 「선지급」에 바로 들어가요(삼우 한국인은 명절·여름 상여가 더해짐). 대한전선·충주는 아직 ERP에 명세서가 없어서 기록·엑셀만 됩니다. 빨간 줄은 그 회사 직원 목록에 없는 이름이에요.</p></div>`}
function gbFillAcct(){const nm=($('gbNnm')?.value||'').trim();gbNew.nm=nm;if(!nm)return;const e=gbEmpOf(nm,gbYm,GB_ADV_CO);if(e&&!$('gbNco').value&&GB_ADV_CO.includes(siteOf(e))){$('gbNco').value=siteOf(e);gbNew.co=siteOf(e)}
  const a=gbAcctOf(nm);if(!a)return;[['gbNbank','bank'],['gbNacct','acct'],['gbNacm','acm']].forEach(([id,f])=>{const el=$(id);if(el&&(!el.value||gbNew.auto)){el.value=a[f]||'';gbNew[f]=a[f]||'';el.parentElement.classList.toggle('auto',!!a[f])}});gbNew.auto=a.from}
function gbAdd(){const nm=($('gbNnm')?.value||'').trim(),co=$('gbNco')?.value||'',a=gbNum($('gbNa')?.value||''),ym=$('gbNym')?.value||gbYm;
  if(!nm){gbMsg('이름을 넣어 주세요.',true);return}if(!co){gbMsg('업체를 골라 주세요.',true);return}if(a===''||a===null||!a){gbMsg('가불금을 넣어 주세요.',true);return}
  const x={id:gbId(),nm,d:$('gbNd')?.value||'',a,bank:($('gbNbank')?.value||'').trim(),acct:($('gbNacct')?.value||'').trim(),acm:($('gbNacm')?.value||'').trim(),m:($('gbNm')?.value||'').trim(),ded:false};
  gbLoad(co,ym).then(()=>{gbSave(co,ym,D=>D.adv.push(x));gbNew={nm:'',co:gbAdvCo!=='전체'?gbAdvCo:'',d:x.d,a:'',bank:'',acct:'',acm:'',ym:'',m:'',auto:''};if(ym!==gbYm)gbMsg(`${+ym.slice(5)}월 급여로 넣었습니다.`);renderGbView();$('gbNnm')?.focus()})}
function gbFindAdv(co,id){const ks=Object.keys(gbMem).filter(k=>k.startsWith(co+'|'));for(const k of ks){const x=gbMem[k].adv.find(y=>y.id===id);if(x)return{k,ym:k.slice(k.lastIndexOf('|')+1),x}}return null}
/* 가불대장 엑셀 넣기 / 받기 */
async function gbImport(file){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');const wb=new ExcelJS.Workbook();await wb.xlsx.load(await file.arrayBuffer());
  const ws=wb.worksheets.find(w=>w.name.trim()==='가불')||wb.worksheets[0],txt=v=>{if(v==null)return'';if(v instanceof Date)return v.toISOString().slice(0,10);if(typeof v==='object')return String(v.result??v.text??(v.richText||[]).map(t=>t.text).join('')??'');return String(v)};
  let hr=0,C={};ws.eachRow((row,r)=>{if(hr)return;const v=[];row.eachCell({includeEmpty:true},(c,i)=>v[i]=txt(c.value).replace(/\s+/g,''));if(v.includes('성명')&&v.some(x=>/가불금/.test(x||''))){hr=r;v.forEach((x,i)=>{if(x&&!(x in C))C[x]=i})}});
  if(!hr)throw new Error('「성명」「가불금」 머리줄을 찾지 못했습니다.');
  const col=re=>{const k=Object.keys(C).find(x=>re.test(x));return k?C[k]:0},cN=col(/^성명/),cC=col(/^업체/),cD=col(/^지급일/),cA=col(/가불금/),cB=col(/계좌/),cG=col(/^구분/),cM=col(/^공제월/),cK=col(/^비고/);
  const fy=(String(file.name).match(/(\d{2})년/)||[])[1],Y0=fy?2000+ +fy:null;await gbLoadAll(true);
  let add=0,skip=0,bad=0;const touched=new Set();
  for(let r=hr+1;r<=ws.rowCount;r++){const row=ws.getRow(r),g=i=>i?txt(row.getCell(i).value).trim():'';const nm=g(cN),a=+(g(cA).replace(/[,\s원]/g,''))||0;if(!nm||!a){if(nm||a)bad++;continue}
    const cr=g(cC),co=GB_FROM[cr]||cr||'기타',dm=g(cD).match(/(\d{4})[.\-/년\s]*(\d{1,2})[.\-/월\s]*(\d{1,2})/),d=dm?`${dm[1]}-${dm[2].padStart(2,'0')}-${dm[3].padStart(2,'0')}`:'';
    const mm=(g(cM).match(/(\d{1,2})\s*월/)||[])[1]||(d?d.slice(5,7):''),Y=Y0||(d?+d.slice(0,4):today().getFullYear());if(!mm){bad++;continue}
    const ym=`${Y}-${String(mm).padStart(2,'0')}`,x={id:gbId(),nm,d,a,bank:g(cB),acct:g(cB+1),acm:g(cB+2),m:[g(cK),g(cM+1)].filter(Boolean).join(' '),ded:/공제/.test(g(cG))};
    const D=gbMem[gbKey(co,ym)]=gbData(co,ym);if(D.adv.some(y=>swNorm(y.nm)===swNorm(nm)&&(y.d||'')===d&&+y.a===a)){skip++;continue}D.adv.push(x);add++;touched.add(gbKey(co,ym))}
  touched.forEach(k=>gbDirty.add(k));if(touched.size)gbSaveLater();
  return`가불대장에서 ${add}건을 넣었습니다.${skip?` 이미 있는 ${skip}건은 건너뛰었어요.`:''}${bad?` 이름·금액·공제월이 없는 ${bad}줄은 뺐어요.`:''}${Y0?` (공제월은 파일 이름대로 ${Y0}년)`:''}`}
/* v250: 「가불대장」 시트 모양 (엑셀 받기·매일 백업 같이 씀) */
function gbAdvSheet(wb,rows,name){/* v257: 원본 「가불대장 26년 1월이후.xlsx」 가불 시트 칸·테두리·글꼴·여백 그대로 */
  const ws=wb.addWorksheet(name||'가불',{pageSetup:{paperSize:9,orientation:'landscape',margins:{left:0.2,right:0.22,top:0.21,bottom:0.18,header:0.315,footer:0.315}},properties:{defaultRowHeight:16.5}}),F=(sz=11,b=false,color,nm='새굴림')=>({name:nm,size:sz,bold:b,...(color?{color:{argb:color}}:{})});
  ws.columns=[5,25.43,9.14,10.29,11.29,10.29,17,10.57,20.29,28.57,6.71,10,13.86,22.29,9.14].map(w=>({width:w,style:{font:F(10)}}));['A','D','K'].forEach(c=>ws.getColumn(c).hidden=true);
  ws.mergeCells('A1:K1');const t=ws.getCell('A1');t.value='가불자 명단';t.font={...F(24,true),underline:true};t.alignment={horizontal:'center',vertical:'middle'};ws.getRow(1).height=31.5;ws.getRow(2).height=17.25;
  const H=['NO.','성명','업체','입사일','지급일','공제일','가불금','급여계좌번호','','','비고','구분','공제월'],md={style:'medium'},th={style:'thin'},hb={style:'hair'},no=undefined;ws.mergeCells('H3:J3');
  const L=[md,hb,hb,hb,hb,hb,hb,hb,no,no,no,md,hb],R=[hb,hb,hb,hb,hb,hb,no,hb,no,hb,md,no,no],B=[hb,hb,hb,hb,hb,hb,hb,th,th,th,th,no,no];
  H.forEach((h,i)=>{const c=ws.getCell(3,i+1),bd={top:md};if(L[i])bd.left=L[i];if(R[i])bd.right=R[i];if(B[i])bd.bottom=B[i];c.border=bd;if(i===8||i===9)return;
    c.value=h;c.font=F(i===1||i===2||i===10?11:10,true,i===6?'FFFF0000':undefined);c.alignment={horizontal:i===6?'right':'center',vertical:'middle'};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFB7DEE8'}};if(i===3||i===4)c.numFmt='mm-dd-yy';if(i===6)c.numFmt='#,##0_ '});
  ws.getCell('H3').border={top:md,left:hb,right:hb,bottom:th};ws.getCell('N3').font=F(10);
  rows.forEach((x,j)=>{const r=4+j,dd=x.d?x.d.replace(/-/g,'.'):'',v=[null,x.nm,GB_SHORT[x.co]||x.co,null,dd,null,+x.a||0,x.bank||'',x.acct||'',x.acm||'',null,x.ded?'공제':null,`${x.ym.slice(5)}월 급여`,x.m||null];
    v.forEach((val,i)=>{if(val==null||val==='')return;const c=ws.getCell(r,i+1);c.value=val;c.font=F(11,false,i===6?'FFFF0000':undefined,i===12||i===13?'맑은 고딕':'새굴림');if(i!==13)c.alignment={horizontal:i===6?'right':'center',vertical:'middle'};
      if(i===4)c.numFmt='mm-dd-yy';if(i===6)c.numFmt='#,##0_ ';if(i===8)c.numFmt='@';if(i===11)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF00'}}})});
  ws.autoFilter={from:'A3',to:`M${3+Math.max(1,rows.length)}`};ws.views=[{state:'frozen',ySplit:3}];
  return ws}
async function gbExport(cos){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');await gbLoadAll(true);const Y=gbYm.slice(0,4),M2=+gbYm.slice(5),want=gbAdvCo==='전체'?null:gbAdvCo;
  const rows=[];Object.entries(gbMem).forEach(([k,D])=>{const i=k.lastIndexOf('|'),co=k.slice(0,i),ym=k.slice(i+1);if(ym.slice(0,4)!==Y||+ym.slice(5)>M2)return;if(want?co!==want:!(cos.includes(co)||!GB_ADV_CO.includes(co)))return;D.adv.forEach(x=>rows.push({...x,co,ym}))});
  rows.sort((a,b)=>a.ym.localeCompare(b.ym)||(a.d||'').localeCompare(b.d||''));
  const wb=new ExcelJS.Workbook();gbAdvSheet(wb,rows);
  const buf=await wb.xlsx.writeBuffer(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
  a.download=`가불대장 ${Y.slice(2)}년 1월~${M2}월${want?' '+(GB_SHORT[want]||want):''}.xlsx`;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500);return rows.length}
/* ---------- 기숙사 공제 ----------
   사용자 12-03: 엑셀 올리기 말고 화면에 바로 기입. 「기숙사 인원현황」 월 시트처럼 기숙사명·호실·인실·월세·전기세·가스비를 방마다 넣으면 ÷인실 → 사람마다 자기 회사 명세서.
   당진(삼우1·삼우2·석문)은 한 표(site '공제·기숙사')에 같이 넣음 — 한 방에 1공장·2공장·석문 사람이 섞여 삶. 대한전선은 따로(지원비·가스비·지난달 관리비, v260).
   방 월세는 rr(방 이름→월세)에 저장, 다음 달은 지난달 방·사람·월세를 이어 받고 전기·가스·수도만 새로. 「개인납부」 = 월세 0 */
const GB_DJ=['삼우1공장','삼우2공장','석문'],GB_DJK='기숙사';
const gbDormCo=co=>GB_DJ.includes(co)?GB_DJK:co,gbStCos=st=>st===GB_DJK?GB_DJ:[st];
function gbRoomName(dorm,ho){dorm=String(dorm||'').replace(/\s+/g,' ').trim();ho=String(ho||'').replace(/\s+/g,' ').trim();const m=ho.match(/^(\S+동)\s/);if(m&&dorm.endsWith(' '+m[1]))dorm=dorm.slice(0,-m[1].length).trim();return`${dorm} ${ho}`.trim()}
function gbRN(r){return r.dorm!=null?gbRoomName(r.dorm,r.ho):String(r.nm||'')}
const GB_F={'대한전선':[['sup','지원비'],['gas','가스비'],['mg','지난달 관리비']]};
function gbFields(st){return GB_F[st]||[['rent','월세'],['elec','전기세'],['gas','가스비'],['water','수도·TV']]}
const gbBlank=()=>({rent:'',self:false,elec:'',gas:'',water:'',stay:'',mg:''});
function gbRoomVal(r,f){return f==='rent'&&r.self?0:r[f]}
/* ERP 직원 기숙사 주소 → 방 */
function gbErpRooms(st,ym){const by=new Map(),no=[];gbStCos(st).forEach(co=>gbPeople(co,ym).forEach(p=>{if(!p.e.uses_dorm)return;const a=dormAddressOf(p.e),q=parseDormAddress(a);if(!a||q.dorm==='주소 미입력'){no.push(p.nm);return}
  const key=q.dorm+'\u0001'+(q.room==='호실 미입력'?'':q.room),ed=String(p.e.dormitory_entry_date||''),d=ed.slice(0,7)===ym&&+ed.slice(8,10)>1?`${+ed.slice(5,7)}/${+ed.slice(8,10)}`:'';
  if(!by.has(key))by.set(key,[]);by.get(key).push({nm:p.nm,co,...(d?{d}:{})})}));
  return{rooms:new Map([...by].sort((a,b)=>a[0].localeCompare(b[0],'ko',{numeric:true}))),no}}
/* 처음 여는 달: ① 예전(v181) 회사별로 넣은 방 ② 지난달 방·사람·월세 ③ ERP 기숙사 주소 */
function gbInitRooms(st,ym){const k=gbKey(st,ym),D=gbData(st,ym);if(D.rooms.length||gbAuto[k])return;gbAuto[k]=1;const P=gbData(st,gbPrevYm(ym)),cos=gbStCos(st);let src='',cnt=0;
  const old=st===GB_DJK?cos.flatMap(co=>gbData(co,ym).rooms.map(r=>({...r,m:r.m.map(x=>({...x,co}))}))):[];
  const alive=x=>{const e=gbEmpOf(x.nm,ym,cos);return !e||gbEmpIn(e,ym)};
  gbSave(st,ym,d=>{d.rr={...(P.rr||{}),...(d.rr||{})};
    if(old.length){old.forEach(r=>d.rooms.push({...gbBlank(),...r,id:gbId(),dorm:r.dorm??r.nm??'',ho:r.ho??''}));src='old';cnt=old.length}
    else if(P.rooms.length){P.rooms.forEach(r=>d.rooms.push({id:gbId(),dorm:r.dorm??r.nm??'',ho:r.ho??'',n:'',...gbBlank(),rent:r.rent??'',self:!!r.self,...(st===GB_DH?{sup:r.sup??GB_SUP,...(r.wt?{wt:1}:{})}:{}),m:r.m.filter(alive).map(x=>({nm:x.nm,...(x.co?{co:x.co}:{}),...(x.w?{w:x.w}:{})}))}));src='prev';cnt=P.rooms.length}
    else{const {rooms}=gbErpRooms(st,ym);rooms.forEach((m,key)=>{const [dorm,ho]=key.split('\u0001');d.rooms.push({id:gbId(),dorm,ho,n:'',...gbBlank(),rent:d.rr[gbRoomName(dorm,ho)]??'',...(st===GB_DH?{sup:GB_SUP}:{}),m})});if(rooms.size){src='erp';cnt=rooms.size}}});
  if(!src)gbDirty.delete(k);else gbMsg(st===GB_DH?(src==='prev'?`${+gbPrevYm(ym).slice(5)}월 방 ${cnt}개와 사는 사람·지원비를 이어 받았습니다. 이번 달 가스비·관리비를 넣어 주세요.`:`ERP 직원 기숙사 주소로 방 ${cnt}개를 채웠습니다. 방마다 가스비·관리비를 넣어 주세요.`):src==='prev'?`${+gbPrevYm(ym).slice(5)}월 방 ${cnt}개와 사는 사람·월세를 이어 받았습니다. 이번 달 전기세·가스비·수도만 넣어 주세요.`:src==='old'?`회사별로 넣어 두었던 방 ${cnt}개를 이 표로 옮겼습니다.`:`ERP 직원 기숙사 주소로 방 ${cnt}개를 채웠습니다. 방마다 월세·전기세·가스비를 넣어 주세요.`)}
function gbSyncErp(st,ym){const {rooms,no}=gbErpRooms(st,ym);let mv=0,nw=0;
  gbSave(st,ym,d=>{rooms.forEach((m,key)=>{const [dorm,ho]=key.split('\u0001'),nm=gbRoomName(dorm,ho);let r=d.rooms.find(x=>gbRN(x)===nm);if(!r){r={id:gbId(),dorm,ho,n:'',...gbBlank(),rent:(d.rr||{})[nm]??'',...(st===GB_DH?{sup:GB_SUP}:{}),m:[]};d.rooms.push(r);nw++}
    m.forEach(x=>{const k=swNorm(x.nm);if(r.m.some(y=>swNorm(y.nm)===k))return;d.rooms.forEach(o=>{o.m=o.m.filter(y=>swNorm(y.nm)!==k)});r.m.push(x);mv++})})});
  gbMsg(`ERP 기숙사 주소와 맞췄습니다: 새 방 ${nw}개, 옮기거나 넣은 사람 ${mv}명.${no.length?` 주소가 없는 기숙사 사람 ${no.length}명(${no.join(', ')})은 손으로 방에 넣어 주세요.`:''}`)}
function gbDormHtml(){const st=gbCo,ym=gbYm,dj=st===GB_DJK,cos=gbStCos(st),D=gbData(st,ym),rooms=D.rooms,F=gbFields(st),PR=gbData(st,gbPrevYm(ym)),dh=st==='대한전선';
  const P=cos.flatMap(co=>gbPeople(co,ym).map(p=>({...p,co}))),inP=new Set(P.map(x=>swNorm(x.nm))),used=new Set(rooms.flatMap(r=>r.m.map(x=>swNorm(x.nm)))),free=P.filter(x=>x.e.uses_dorm&&!used.has(swNorm(x.nm)));/* v187: 「+ 사람」은 직원 정보 「기숙사 사용」 체크한 사람만 */
  const sh=c=>GB_SHORT[c]||c,fv=(r,k)=>k==='dorm'||k==='ho'?(r[k]??''):k==='rent'&&r.self?'개인납부':r[k]==null||r[k]===''?'':slN(r[k]);
  const inp=(r,k)=>{const pv=k==='rent'?(PR.rooms.find(x=>gbRN(x)===gbRN(r))?.rent??(D.rr||{})[gbRN(r)]):null;
    return`<input class="swd-in" data-r="${r.id}" data-k="${k}" value="${esc(fv(r,k))}"${k==='dorm'?' placeholder="기숙사명"':k==='ho'?' placeholder="호실"':k==='n'?` inputmode="decimal" placeholder="${r.m.length}" title="비워 두면 사는 사람 수"`:` inputmode="decimal"${pv!=null&&pv!==''?` placeholder="${slN(pv)}"`:''}${k==='rent'?' title="본인이 직접 내면 「개인납부」라고 쓰기"':''}`}>`};
  /* v183: 회사는 ERP 직원 정보에서 자동(글자로만 표시). 직원 목록에서 못 찾은 이름만 고르는 칸 */
  const coSel=(r,x)=>x.co?`<span class="gb-mtag">${esc(sh(x.co))}</span>`:`<select class="gb-mco bad" data-r="${r.id}" data-p="${esc(x.nm)}"><option value="">회사?</option>${GB_DJ.map(c=>`<option value="${esc(c)}"${c===x.co?' selected':''}>${esc(sh(c))}</option>`).join('')}</select>`;
  const fC=dj&&gbDjF!=='전체'?gbDjF:'',vis=fC?rooms.filter(r=>!r.m.length||r.m.some(x=>x.co===fC)):rooms,freeV=fC?free.filter(o=>o.co===fC):free;
  const diffs=[];
  const body=vis.map(r=>{const n=gbRoomN(r),net=dh?Math.max(0,(+r.gas||0)+(+r.mg||0)-(+r.sup||0)):F.reduce((t,[k])=>t+(+gbRoomVal(r,k)||0),0),one=n?net/n:0;
    const chips=r.m.map(x=>{const ok=inP.has(swNorm(x.nm)),ea=gbAddrDiff(r,x,ym,cos);if(ea)diffs.push(`${x.nm}(ERP: ${ea})`);return`<span class="swd-chip${ok?'':' gone'}${ea?' addr':''}"${!ok?' title="이 달 직원 명단에 없음"':ea?` title="ERP 직원 정보 기숙사 주소: ${esc(ea)}"`:''}>${ea?'⚠ ':''}${esc(x.nm)}${dj?coSel(r,x):''}${dh?'':`<input class="swd-d" data-r="${r.id}" data-p="${esc(x.nm)}" value="${esc(x.d||'')}" placeholder=" " title="달 중간에 들어왔으면 눌러서 입실일 (예 7/26)">`}${dh&&r.wt?`<input class="gb-w" data-r="${r.id}" data-p="${esc(x.nm)}" value="${esc(x.w||'')}" inputmode="decimal" placeholder="비율" title="예: 7 과 3 을 넣으면 70%와 30%">`:''}<button type="button" class="swd-x" data-r="${r.id}" data-p="${esc(x.nm)}" title="이 방에서 빼기">×</button></span>`}).join('');
    const add=dh&&(r.m.length>1||r.wt)?`<button type="button" class="gb-wt${r.wt?' on':''}" data-r="${r.id}" title="${r.wt?'누르면 다시 똑같이 나눔':'사람마다 다르게 나누는 방이면 누르기'}">${r.wt?'비율로 나눔 ×':'비율로'}</button>${r.wt&&!gbWtOk(r)?'<span class="gb-wtw">비율을 모두 넣어 주세요. 그 전까지는 똑같이 나눠요</span>':''}`:'';
    return`<tr><td class="in nm">${inp(r,'dorm')}</td><td class="in ho">${inp(r,'ho')}</td><td class="l swd-mem">${chips}${add}${r.m.length?'':` <button type="button" class="swd-del" data-r="${r.id}">방 지우기</button>`}</td><td class="in n">${inp(r,'n')}</td>${F.map(([k])=>`<td class="in">${inp(r,k)}</td>`).join('')}<td class="r">${dh&&gbWtOk(r)?r.m.map(x=>`<span class="gb-wl">${esc(x.nm)} ${slN(net*gbPart(r,x))}</span>`).join(''):n&&r.m.length?slN(one):''}</td></tr>`}).join('');
  const tot=k=>vis.reduce((t,r)=>t+(+gbRoomVal(r,k)||0),0),pm=String(+gbPrevYm(ym).slice(5)).padStart(2,'0');
  const note=dh?`1인 몫 = (가스비 + ${pm}월 관리비 − 지원비) ÷ 인실(비워 두면 사는 사람 수). 지원비는 방마다 ${slN(GB_SUP)}원이 자동으로 들어가고, 그 방만 다르면 고치면 됩니다(안 주는 방은 0). 가스비·관리비를 더해도 지원비보다 적으면 0원입니다.<br>사람마다 다르게 내는 방은 「비율로」를 누르고 이름 옆에 비율을 넣으세요(예: 7과 3). 지원비를 뺀 금액을 비율대로 나누고, 지원비와 비율은 다음 달에도 이어집니다. 대한전선 명세서는 아직 ERP에 없어서 만들 때 연결해요.`
    :`삼우 사람은 그 공장 명세서 기숙사비·가스비·전기세·수도세(1공장은 티비수신료)로 들어갑니다. 석문 사람은 「급여 · 석문」 명세서로 들어갑니다. 달 중간에 들어온 사람도 그 달 몫을 다 냅니다(선불). 중간에 들어온 사람만 이름 옆 회사 글씨 오른쪽 빈칸을 눌러 입실일을 넣으면 명세서에 "${ym.slice(5)}월 기숙사비(7/26입실)"처럼 붙어요.`;
  const cntOf=c=>rooms.reduce((t,r)=>t+r.m.filter(x=>c==='전체'||x.co===c).length,0),fBar=dj?`<span class="gb-cos gb-djfs">${['전체',...GB_DJ].map(c=>`<button type="button" class="gb-djf${c===gbDjF?' on':''}" data-c="${esc(c)}">${esc(c==='전체'?'전체':sh(c))} ${cntOf(c)}</button>`).join('')}</span>`:'';
  /* v186: 방마다 있던 「+ 사람」 대신 위에 하나: 사람 고르고 → 방 고르면 들어감 */
  if(gbPick&&!freeV.some(o=>o.co+'|'+o.nm===gbPick))gbPick='';
  const pick=`<span class="gb-pick"><select id="gbAddP"><option value="">+ 사람 넣기 (방에 없는 ${freeV.length}명)</option>${freeV.map(o=>`<option value="${esc(o.co+'|'+o.nm)}"${o.co+'|'+o.nm===gbPick?' selected':''}>${esc(o.nm)}${dj?' · '+esc(sh(o.co)):''}</option>`).join('')}</select>${gbPick?`<select id="gbAddR"><option value="">→ 어느 방?</option>${rooms.map(r=>`<option value="${r.id}">${esc(gbRN(r)||'이름 없는 방')} (${r.m.length}명)</option>`).join('')}</select>`:''}</span>`;
  return`<div class="sws-card"><div class="py-bar">${fBar}${pick}<button type="button" class="ghost sm" id="swdAddRoom">+ 방 추가</button><button type="button" class="ghost sm" id="swdPrev">지난달 방·사람 가져오기</button><span class="sws-sum">방 <b>${vis.length}</b>개 · <b>${fC?cntOf(fC):used.size}</b>명</span></div>
    <div class="sws-scroll"><table class="sws-ded swd-t"><thead><tr><th>기숙사명</th><th>호실</th><th>사는 사람${dj?' (회사)':''} · × 누르면 빼기</th><th>인실</th>${F.map(([,l])=>`<th>${l}</th>`).join('')}<th>1인 몫</th></tr></thead><tbody>${body||`<tr><td colspan="${5+F.length}">방이 없습니다. 「+ 방 추가」로 만들거나 ERP 직원 정보에 기숙사 주소를 넣어 주세요.</td></tr>`}</tbody>
    ${vis.length?`<tfoot><tr><td class="l" colspan="4">합계</td>${F.map(([k])=>`<td class="r">${slN(tot(k))}</td>`).join('')}<td></td></tr></tfoot>`:''}</table></div>
    <p class="sws-note">${dh?'':'방마다 그 달 금액을 넣으면 인실(비워 두면 사는 사람 수)로 나눕니다. 월세는 저장돼서 다음 달에 그대로 이어지고(흐린 숫자 = 지난달 월세), 전기세·가스비·수도는 매달 새로 넣어요. 본인이 직접 내는 방은 월세에 「개인납부」.<br>'}${note}<br>${diffs.length?`<b class="gb-addr-w">⚠ ERP 직원 정보 기숙사 주소와 방이 다른 사람 ${diffs.length}명: ${diffs.map(esc).join(', ')}</b> (자동으로 바꾸지 않아요. 맞는 쪽으로 고쳐 주세요)<br>`:''}방에 없는 사람 ${freeV.length}명: ${freeV.map(o=>esc(o.nm)+(dj?`(${esc(sh(o.co))})`:'')).join(', ')||'-'}</p></div>
  ${gbPpHtml(st,ym,dh?[['net','명세서 금액']]:F)}`}
/* 사람별 (명세서에 들어가는 값): 방 몫이 기본, 칸에 넣거나 붙여넣으면 그 값 */
function gbPpHtml(st,ym,F){const dj=st===GB_DJK,cos=gbStCos(st).filter(c=>!dj||gbDjF==='전체'||c===gbDjF),D=gbData(st,ym),rows=[],sums=[];
  cos.forEach(co=>{const inP=new Set(gbPeople(co,ym).map(x=>swNorm(x.nm))),m=gbShares(co,ym);let n=0,t=0;m.forEach((o,k)=>{const s=F.reduce((a,[f])=>a+(+o[f]||0),0);rows.push({k,o,co,ok:inP.has(k),s});n++;t+=s});if(n)sums.push([co,n,t])});
  const cell=(x,f)=>{const p=(D.pp||{})[x.k]||{},v=f==='net'&&(gbHas(p.gas)||gbHas(p.mg)||gbHas(p.net))?x.o.net:p[f],own=v!==undefined&&v!=='',r=gbRoomShare(st,ym,x.k,f),df=own&&r!=null&&Math.abs(r-(+v||0))>1;
    return`<td class="in${df?' diff':''}"${df?` title="방으로 나눈 값 ${slN(r)}과 다름"`:''}><input class="gb-pp${own?'':' rm'}" data-p="${esc(x.k)}" data-nm="${esc(x.o.nm)}" data-co="${esc(x.co)}" data-f="${f}" inputmode="decimal" value="${own?esc(slN(+v||0)):''}" placeholder="${r!=null?slN(r):''}"></td>`};
  return`<div class="sws-card"><div class="sws-h"><b>사람별 공제 (명세서에 들어가는 값)</b> <span>${st===GB_DH?'회색 = 지원비를 빼고 나눈 본인 금액. 명세서에는 이 금액만 들어갑니다. 한 사람만 다르게 하려면 그 칸에 넣으세요.':'회색 = 방 금액 ÷ 인실. 한 사람만 다르게 하려면 그 칸에 넣으세요.'}</span></div>
    <div class="sws-scroll"><table class="sws-ded"><thead><tr><th>No</th><th>성명</th>${dj?'<th>회사</th>':''}<th>방</th>${F.map(([,l])=>`<th>${l}</th>`).join('')}${st===GB_DH?'':'<th>합계</th>'}</tr></thead><tbody>
    ${rows.map((x,i)=>`<tr${x.ok?'':' class="miss" title="이 달 직원 명단에 없음"'}><td>${i+1}</td><td class="l">${esc(x.o.nm)}</td>${dj?`<td>${esc(GB_SHORT[x.co]||x.co)}</td>`:''}<td class="l">${esc(x.o.room||'')}${x.o.d?` <span class="sws-tag">${esc(x.o.d)} 입실</span>`:''}</td>${F.map(([f])=>cell(x,f)).join('')}${st===GB_DH?'':`<td class="r">${slN(x.s)}</td>`}</tr>`).join('')||`<tr><td colspan="${5+F.length}">아직 없습니다.</td></tr>`}</tbody>
    ${sums.length?`<tfoot>${sums.map(([c,n,t])=>`<tr><td class="l" colspan="${dj?4:3}">${esc(c)} ${n}명 → ${c==='대한전선'?'기록만':'명세서'}</td>${F.map(([f])=>`<td class="r">${slN(rows.filter(x=>x.co===c).reduce((a,x)=>a+(+x.o[f]||0),0))}</td>`).join('')}${st===GB_DH?'':`<td class="r">${slN(t)}</td>`}</tr>`).join('')}</tfoot>`:''}</table></div></div>`}
/* v188: 방에 넣은 사람의 ERP 기숙사 주소가 이 방과 다르면 그 주소(표시만, 자동으로 안 바꿈). 주소가 없으면 '' */
function gbAddrKey(v){const q=parseDormAddress(v);return(q.dorm+' '+q.room).replace(/\s+/g,'').replace(/마을/g,'').replace(/빌라/g,'빌').toLowerCase()}
function gbAddrDiff(r,x,ym,cos){const e=gbEmpOf(x.nm,ym,cos);if(!e)return'';const a=String(dormAddressOf(e)||'').trim();if(!a||!gbRN(r))return'';return gbAddrKey(a)===gbAddrKey(gbRN(r))?'':a}
function gbRoomShare(st,ym,k,f){for(const r of gbData(st,ym).rooms){const x=r.m.find(x=>swNorm(x.nm)===k);if(x){const q=gbPart(r,x),v=f==='net'?(gbHas(r.gas)||gbHas(r.mg)?Math.max(0,(+r.gas||0)+(+r.mg||0)-(+r.sup||0)):''):gbRoomVal(r,f);return q&&v!==''&&v!=null?(+v||0)*q:null}}return null}
/* 붙여넣기(보조): 머리줄 있으면 칸 이름으로, 없으면 No·부서명·성명·기숙사비·가스비·전기세·수도세 순서 */
async function gbPaste(text){const L=text.replace(/\r/g,'').split('\n').map(l=>l.split('\t')).filter(c=>c.some(x=>x.trim()));if(!L.length)return;
  let H=null,s=0;const hi=L.findIndex(c=>c.some(x=>/성\s*명|이\s*름/.test(x)));if(hi>=0){H=L[hi].map(x=>x.replace(/\s+/g,''));s=hi+1}
  const fOf=h=>/관리비/.test(h)?'mg':/숙소/.test(h)?'stay':/기숙사|월세/.test(h)?'rent':/가스/.test(h)?'gas':/전기/.test(h)?'elec':/수도|수신료|티비|TV/i.test(h)?'water':null;
  let iN,map=[];if(H){iN=H.findIndex(x=>/성명|이름/.test(x));H.forEach((h,i)=>{const f=fOf(h);if(f)map.push([i,f])})}else{const c=L[0];iN=/^\d+$/.test((c[0]||'').trim())?2:0;['rent','gas','elec','water'].forEach((f,j)=>map.push([iN+1+j,f]))}
  const val=v=>{v=String(v??'').trim();if(v==='')return undefined;if(/^-+$/.test(v)||/개인/.test(v))return 0;const n=+v.replace(/[,\s원]/g,'');return isFinite(n)?Math.round(n):undefined};
  const ym=gbYm,tally=new Map(),miss=[];let n=0;
  for(const c of L.slice(s)){const nm=String(c[iN]||'').trim();if(!nm||/^(합\s*계|계)$/.test(nm))continue;const e=gbEmpOf(nm,ym,GB_DORM_CO),co=e?siteOf(e):'',st=co?gbDormCo(co):gbCo;if(!e)miss.push(nm);await gbLoad1(st,ym);
    gbSave(st,ym,D=>{const k=swNorm(nm),p=D.pp[k]=D.pp[k]||{nm};if(co)p.co=co;if(st===GB_DH){const L=map.map(([i])=>val(c[i])).filter(v=>v!==undefined);if(L.length){delete p.gas;delete p.mg;p.net=L.reduce((a,v)=>a+v,0)}return}map.forEach(([i,f])=>{const v=val(c[i]);if(v!==undefined)p[f]=v})});tally.set(co||'회사 모름',(tally.get(co||'회사 모름')||0)+1);n++}
  gbMsg(`붙여넣은 ${n}명을 넣었습니다: ${[...tally].map(([c,x])=>`${c} ${x}명`).join(', ')}.${miss.length?` 직원 목록에 없는 이름 ${miss.length}명(${miss.join(', ')})은 명세서로 가지 않아요. 이름을 확인해 주세요.`:''}`,!!miss.length);renderGbView()}
function gbRefocus(fn){const a=document.activeElement,f=a&&a.dataset?[a.className,a.dataset.r||'',a.dataset.k||'',a.dataset.p||'',a.dataset.f||'',a.dataset.id||'',a.id]:null;fn();if(f){const el=f[6]?$(f[6]):[...document.querySelectorAll('#gbOut input')].find(x=>x.className===f[0]&&(x.dataset.r||'')===f[1]&&(x.dataset.k||'')===f[2]&&(x.dataset.p||'')===f[3]&&(x.dataset.f||'')===f[4]&&(x.dataset.id||'')===f[5]);if(el){el.focus();try{el.select()}catch(e){}}}}
const gbNum=v=>{const n=String(v).trim().replace(/,/g,'');return n===''?'':(isFinite(+n)?+n:null)};
$('gbView').addEventListener('change',e=>{const t=e.target,co=gbCo,ym=gbYm;
  if(t.id==='gbYm'){if(t.value){gbYm=t.value;gbMsg('');renderGbView()}return}
  if(t.id==='gbImpF'){const f=t.files[0];t.value='';if(!f)return;gbMsg('가불대장을 읽는 중…');gbImport(f).then(m=>{gbMsg(m);renderGbView()}).catch(er=>gbMsg('가불대장을 못 읽었습니다: '+(er.message||er),true));return}
  if(t.id==='gbNnm'){gbFillAcct();return}
  if(t.classList.contains('gb-e')){const h=gbFindAdv(t.dataset.co,t.dataset.id),f=t.dataset.f;if(!h)return;let v=t.value.trim();if(f==='a'){v=gbNum(v);if(v===null||v===''){gbMsg('숫자만 넣어 주세요.',true);return}}
    if(f==='d'){const m=v.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);if(m)v=`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`}
    const i=h.k.lastIndexOf('|');gbSave(h.k.slice(0,i),h.ym,D=>{const x=D.adv.find(y=>y.id===t.dataset.id);if(x)x[f]=v});gbRefocus(renderGbView);return}
  if(t.classList.contains('gb-pp')){const v=gbNum(t.value);if(v===null){gbMsg('숫자만 넣어 주세요.',true);return}gbSave(co,ym,D=>{const k=t.dataset.p,p=D.pp[k]=D.pp[k]||{nm:t.dataset.nm};if(co===GB_DJK&&t.dataset.co)p.co=t.dataset.co;if(t.dataset.f==='net'){delete p.gas;delete p.mg}if(v==='')delete p[t.dataset.f];else p[t.dataset.f]=v;if(!GB_KS.some(f=>p[f]!==undefined))delete D.pp[k]});gbRefocus(renderGbView);return}
  if(t.classList.contains('swd-in')){const k=t.dataset.k,txt=k==='nm'||k==='dorm'||k==='ho',self=k==='rent'&&/개인/.test(t.value),v=txt?t.value.trim():self?0:gbNum(t.value);if(v===null){gbMsg('숫자만 넣어 주세요.'+(k==='rent'?' (본인이 내면 「개인납부」)':''),true);return}
    gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r);if(!r)return;if(k==='sup'){r.sup=v===''?GB_SUP:Math.abs(v);return}if(r.dorm==null&&(k==='dorm'||k==='ho')){r.dorm=r.nm||'';r.ho=''}r[k]=v;if(k==='rent'){r.self=self;d.rr=d.rr||{};if(v!==''&&gbRN(r)&&!self)d.rr[gbRN(r)]=v}});gbRefocus(renderGbView);return}
  if(t.classList.contains('gb-w')){const v=gbNum(t.value);if(v===null||v<0){gbMsg('비율은 숫자로 넣어 주세요. (예: 7)',true);return}gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r),m=r&&r.m.find(x=>x.nm===t.dataset.p);if(m){if(v)m.w=v;else delete m.w}});gbRefocus(renderGbView);return}
  if(t.classList.contains('gb-mco')){gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r),m=r&&r.m.find(x=>x.nm===t.dataset.p);if(m)m.co=t.value});renderGbView();return}
  if(t.classList.contains('swd-d')){const v=t.value.trim();gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r),m=r&&r.m.find(x=>x.nm===t.dataset.p);if(m){if(v)m.d=v;else delete m.d}});gbRefocus(renderGbView);return}
  if(t.id==='gbAddP'){gbPick=t.value;renderGbView();if(gbPick)$('gbAddR')?.focus();return}
  if(t.id==='gbAddR'){if(!t.value||!gbPick)return;const v=gbPick,i=v.indexOf('|'),mc=v.slice(0,i),nm=v.slice(i+1),rid=t.value;gbPick='';gbSave(co,ym,d=>{d.rooms.forEach(r=>{r.m=r.m.filter(x=>swNorm(x.nm)!==swNorm(nm))});const r=d.rooms.find(x=>x.id===rid);if(r)r.m.push(co===GB_DJK?{nm,co:mc}:{nm})});renderGbView();return}
  if(t.classList.contains('swd-add')){const v=t.value,i=v.indexOf('|');if(i<0)return;const mc=v.slice(0,i),nm=v.slice(i+1);gbSave(co,ym,d=>{d.rooms.forEach(r=>{r.m=r.m.filter(x=>swNorm(x.nm)!==swNorm(nm))});const r=d.rooms.find(x=>x.id===t.dataset.r);if(r)r.m.push(co===GB_DJK?{nm,co:mc}:{nm})});renderGbView();return}
  if(t.id&&t.id.startsWith('gbN'))gbNew[{gbNco:'co',gbNd:'d',gbNa:'a',gbNbank:'bank',gbNacct:'acct',gbNacm:'acm',gbNym:'ym',gbNm:'m'}[t.id]]=t.value;
  if(t.id==='gbNd'&&t.value&&!gbNew.ymPicked){gbNew.ym=t.value.slice(0,7);const sel=$('gbNym');if(sel&&[...sel.options].some(o=>o.value===gbNew.ym))sel.value=gbNew.ym;else renderGbView()}
  if(t.id==='gbNym')gbNew.ymPicked=true;});
$('gbView').addEventListener('input',e=>{const t=e.target;if(t.id==='gbNnm'){gbNew.nm=t.value;const nm=t.value.trim();if(nm&&[...document.querySelectorAll('#gbNL option')].some(o=>o.value===nm))gbFillAcct();return}
  const f={gbNa:'a',gbNbank:'bank',gbNacct:'acct',gbNacm:'acm',gbNm:'m'}[t.id];if(f){gbNew[f]=t.value;if(f!=='a'&&f!=='m'){t.parentElement.classList.remove('auto')}}});
$('gbView').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.id&&/^gbN(a|m|acct|acm|bank)$/.test(e.target.id)){e.preventDefault();gbAdd()}});
$('gbView').addEventListener('paste',e=>{if(currentTab!=='기숙사비'||!gbCo)return;const tx=(e.clipboardData||window.clipboardData)?.getData('text')||'';if(!/\t/.test(tx)&&!/\n.*\S/.test(tx.trim()))return;e.preventDefault();gbPaste(tx)});
$('gbView').addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;const co=gbCo,ym=gbYm;
  if(t.classList.contains('gb-co')){if(currentTab==='가불')gbAdvCo=t.dataset.co;else gbCo=t.dataset.co;gbMsg('');renderGbView();return}
  if(t.classList.contains('gb-djf')){gbDjF=t.dataset.c;renderGbView();return}
  if(t.id==='gbAdd'){gbAdd();return}
  if(t.id==='gbImp'){$('gbImpF')?.click();return}
  if(t.id==='gbExp'){t.disabled=true;gbExport(gbCos()).then(n=>gbMsg(`가불대장 ${n}건을 엑셀로 받았습니다.`)).catch(er=>gbMsg('엑셀을 만들지 못했습니다: '+(er.message||er),true)).finally(()=>{t.disabled=false});return}
  if(t.classList.contains('gb-ded')){const h=gbFindAdv(t.dataset.co,t.dataset.id);if(!h)return;const i=h.k.lastIndexOf('|');gbSave(h.k.slice(0,i),h.ym,D=>{const x=D.adv.find(y=>y.id===t.dataset.id);if(x)x.ded=!x.ded});renderGbView();return}
  if(t.classList.contains('swa-del')){const h=gbFindAdv(t.dataset.co,t.dataset.id);if(!h)return;const i=h.k.lastIndexOf('|');gbSave(h.k.slice(0,i),h.ym,D=>{D.adv=D.adv.filter(x=>x.id!==t.dataset.id)});renderGbView();return}
  if(t.id==='gbSync'){gbSyncErp(co,ym);renderGbView();return}
  if(t.id==='swdAddRoom'){gbSave(co,ym,d=>d.rooms.push({id:gbId(),dorm:'',ho:'',n:'',...gbBlank(),...(co===GB_DH?{sup:GB_SUP}:{}),m:[]}));renderGbView();const ins=document.querySelectorAll('#gbOut .swd-in[data-k="dorm"]'),el=ins[ins.length-1];if(el){el.focus();el.select()}return}
  if(t.id==='swdPrev'){const P=gbData(co,gbPrevYm(ym)),M=+gbPrevYm(ym).slice(5);if(!P.rooms.length){gbMsg(`${M}월에 넣은 방이 없습니다.`,true);return}if(gbData(co,ym).rooms.length){gbMsg('이번 달에 이미 방이 있어서 가져오지 않았습니다. (방이 하나도 없을 때만 가져와요. ERP와 맞추려면 「ERP 기숙사 주소와 맞추기」)',true);return}
    const here=new Set(gbStCos(co).flatMap(c=>gbPeople(c,ym)).map(x=>swNorm(x.nm)));gbSave(co,ym,d=>{d.rr={...(P.rr||{}),...(d.rr||{})};P.rooms.forEach(r=>d.rooms.push({id:gbId(),dorm:r.dorm??r.nm??'',ho:r.ho??'',n:'',...gbBlank(),rent:r.rent??'',self:!!r.self,...(co===GB_DH?{sup:r.sup??GB_SUP,...(r.wt?{wt:1}:{})}:{}),m:r.m.filter(x=>here.has(swNorm(x.nm))).map(x=>({nm:x.nm,...(x.co?{co:x.co}:{}),...(x.w?{w:x.w}:{})}))}))});gbMsg(`${M}월 방 ${P.rooms.length}개를 가져왔습니다.`);renderGbView();return}
  if(t.classList.contains('gb-wt')){gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r);if(r){if(r.wt)delete r.wt;else r.wt=1}});renderGbView();const el=document.querySelector(`#gbOut .gb-w[data-r="${t.dataset.r}"]`);if(el)el.focus();return}
  if(t.classList.contains('swd-x')){gbSave(co,ym,d=>{const r=d.rooms.find(x=>x.id===t.dataset.r);if(r)r.m=r.m.filter(x=>x.nm!==t.dataset.p)});renderGbView();return}
  if(t.classList.contains('swd-del')){gbSave(co,ym,d=>{d.rooms=d.rooms.filter(x=>!(x.id===t.dataset.r&&!x.m.length))});renderGbView();return}});
/* ---------- 삼우 명세서가 쓰는 값 (예전 v172 함수 이름 그대로) ---------- */
function swsIsTab(t){return t==='slip'||t==='bill'}
const swGbCo=()=>`삼우${swB.plant}공장`;
function swdRooms(){/* v182: 당진 한 표에서 이 공장 사람만 (사람별 칸에 넣은 이름도) */return[{m:[...gbShares(swGbCo(),swB.ym).values()].map(o=>({k:swNorm(o.nm),nm:o.nm,d:o.d||''}))}]}
function swaList(){return gbData(swGbCo(),swB.ym).adv.map(x=>({...x,k:swNorm(x.nm)}))}
function swdShares(){return gbShares(swGbCo(),swB.ym)}
function swaSum(k){return swaList().reduce((t,x)=>t+(x.k===k?(+x.a||0):0),0)}
function swsAdvCell(c){const d=c.D.find(x=>x.k==='adv');return d.a?slN(d.a)+(d.auto?' <span class="sws-ph0">상여</span>':''):''}
/* v189: 급여 화면 위 「저장된 달」 버튼 (사용자 12-03 "명세서 달별로 저장되게, 언제든 몇 월 누르면 볼 수 있게, 청구내역서도"). 저장은 원래 자동 저장(v113 세원·v124 삼우) 그대로,
   달 버튼을 누르면 그 달 저장본을 불러와 명세서를 바로 엶. 지금 화면이 저장된 상태면 묻지 않음 */
const MB={py:{y:0},sw:{y:0}};
function mbRender(kind,saved,cur){const box=$(kind==='py'?'pyMonths':'swMonths');if(!box)return;const L=saved||[],has=new Set(L.map(x=>x.ym)),T=today().getFullYear();
  const ys=[...new Set(L.map(x=>+x.ym.slice(0,4)))];if(!MB[kind].y)MB[kind].y=cur?+cur.slice(0,4):(ys.length?Math.max(...ys):T);const Y=MB[kind].y;
  const info=L.find(x=>x.ym===cur);
  box.innerHTML=`<button type="button" class="mb-y" data-mbk="${kind}" data-mby="-1" title="이전 해">◀</button><b class="mb-yl">${Y}년</b><button type="button" class="mb-y" data-mbk="${kind}" data-mby="1" title="다음 해">▶</button>`
    +Array.from({length:12},(_,i)=>{const ym=`${Y}-${String(i+1).padStart(2,'0')}`,s=has.has(ym),on=ym===cur;return`<button type="button" class="mb-m${s?' s':''}${on?' on':''}" data-mbk="${kind}" data-ym="${ym}"${s||on?'':' disabled title="저장본 없음"'}>${i+1}월</button>`}).join('')
    +(info?`<small class="mb-info">${+cur.slice(5)}월 · ${esc(swTime(info.saved_at))}${info.saved_by?' '+esc(info.saved_by):''} 저장</small>`:'')}
document.addEventListener('click',async e=>{const b=e.target.closest('button[data-mbk]');if(!b)return;const kind=b.dataset.mbk;
  if(b.dataset.mby){MB[kind].y+=+b.dataset.mby;if(kind==='py')pySaveUi();else swSaveUi();return}
  const ym=b.dataset.ym;if(!ym)return;
  /* v272: 이 달 저장본이 있는데 아직 안 불러온 화면(기기에 모아 둔 가치업으로 저절로 만든 것 등)이면, 같은 달이어도 저장본을 불러옴 */if(kind==='py'){if(pyS&&pyYm()===ym&&(AUTO.own.has(PY_SITE+'|'+ym)||!pySaved?.some(x=>x.ym===ym))){pyTab='sl';renderPayView();return}
    const sel=$('pySaved');sel.value=ym;const cur=pyS?PY_SITE+'|'+pyYm():'',clean=!pyS||AUTO.sig[cur]===pySig();await pyLoadMonth(clean);if(pyS&&pyYm()===ym){pyTab='sl';renderPayView()}return}
  if(swB&&swB.ym===ym&&(AUTO.own.has(swSite()+'|'+ym)||!swSaved?.some(x=>x.ym===ym))){if(!swB.dh)swTab='slip';renderSwView();return}
  const sel=$('swSaved');sel.value=ym;const cur=swB?swSite()+'|'+swB.ym:'',clean=!swB||!swG||(swB.gen&&swG===swAutoG)||AUTO.sig[cur]===swSig();await swLoadMonth(clean);if(swB&&swB.ym===ym&&!swB.dh){swTab='slip';renderSwView()}});
/* v189: 삼우 「도급비/청구내역서」 탭 — 그 달 엑셀의 청구내역서(생산직) 시트를 화면에 그대로. 시간 칸(근무일수·근무시간: 평일·연장·휴일·심야 등)은 파랑 */
const xlColL=n=>{let s='';while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26)}return s};
function swBillHtml(R){const W=R&&R._ws;if(!W)return'<p class="py-help">청구내역서를 아직 못 만들었습니다.</p>';const {WS,sst}=W,sn=Object.keys(WS).find(n=>/^청구내역.*생산직/.test(n));if(!sn)return'<p class="py-help bad">청구내역서(생산직) 시트를 못 찾았습니다.</p>';
  const x=WS[sn],V=(c,r)=>{try{return swCellV(x,c+r,sst)}catch(e){return null}},txt=v=>v==null?'':String(v).replace(/\s+/g,' ').trim();
  const cols=[];for(let i=1;i<=60;i++){const c=xlColL(i),h=txt(V(c,7));if(h&&!/^#/.test(h))cols.push({c,h,i})}
  const hi=c=>{const i=cols.find(o=>o.c===c)?.i||0;return i>=9&&i<=19};/* I~S = 근무일수·근무시간 */
  const fmt=(v,c)=>{if(v==null||v==='')return'';if(typeof v==='number'||/^-?[\d,.]+$/.test(String(v))){const n=typeof v==='number'?v:+String(v).replace(/,/g,'');if(!isFinite(n))return esc(String(v));if(!n)return'';return hi(c)?String(Math.round(n*100)/100):slN(Math.round(n))}return esc(txt(v))};
  const rows=[];let blank=0;for(let r=8;r<=200&&blank<15;r++){const vals=cols.map(o=>V(o.c,r)),any=vals.some((v,j)=>cols[j].i>=3&&v!=null&&String(v).trim()!==''&&+v!==0);if(!any){blank++;continue}blank=0;const nm=txt(V('C',r)),sum=!nm||/계/.test(nm)||!+V('G',r);rows.push({r,vals,sum})}
  const M=+swB.ym.slice(5);
  return`<div class="sws-card"><div class="sws-h"><b>${M}월 도급비/청구내역서</b> <span>그 달 엑셀 「${esc(sn)}」 시트 그대로입니다. <b class="bl-h">파란 칸</b> = 근무일수·근무시간(연장·휴일·심야 등 시간), 나머지는 금액. 엑셀로 받으려면 위 「근태표 엑셀 받기」.</span></div>
    <div class="sws-scroll"><table class="sws-ded bl-t"><thead><tr>${cols.map(o=>`<th class="${hi(o.c)?'bl-h':''}">${esc(o.h)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map(o=>`<tr${o.sum?' class="bl-sum"':''}>${o.vals.map((v,j)=>{const c=cols[j].c,isT=cols[j].i<=6;return`<td class="${isT?'l':'r'}${hi(c)?' bl-hc':''}">${isT?esc(txt(v instanceof Date?v.toISOString().slice(0,10):v)):fmt(v,c)}</td>`}).join('')}</tr>`).join('')}</tbody></table></div></div>`}
/* v193(처음 v190): 가치업 근무기록은 한 번만 넣으면 세원·삼우1·삼우2·대한전선 화면이 같이 씀 (사용자 12-03).
   가치업 파일은 회사마다 따로 나옴(시트 이름 「세원 …」「삼우 N공장 …」「대한전선 …」). 어느 급여 화면에 넣든 넣은 파일을 모두 모아 두고,
   세원 화면은 세원 파일만, 삼우·대한전선 화면은 나머지 파일만 씀. 모아 둔 파일은 이 기기(IndexedDB)에 20일 동안 둠.
   가치업이 비어 있는 급여 화면에 들어가면 모아 둔 파일 중 그 화면 것을 자동으로 넣음. 이미 가치업이 들어 있는 화면(저장한 달 불러온 것 포함)은 건드리지 않음.
   v272: 「가치업 지우기」는 그 회사 화면에서만 모아 둔 파일을 안 쓰게 함(erp_gcu_off). */
const GCU={files:null,from:'',at:0,ver:0,done:{},busy:false,loaded:null,tag:new WeakMap()},GCU_DAYS=20;
function gcuDb(){return new Promise((ok,no)=>{try{const r=indexedDB.open('erp-gcu',1);r.onupgradeneeded=()=>r.result.createObjectStore('k');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)}catch(e){no(e)}})}
async function gcuIdb(mode,val){try{const db=await gcuDb();return await new Promise((ok,no)=>{const tx=db.transaction('k',mode==='get'?'readonly':'readwrite'),st=tx.objectStore('k');const r=mode==='get'?st.get('last'):mode==='del'?st.delete('last'):st.put(val,'last');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}catch(e){console.warn('가치업 같이 쓰기 저장',e);return null}}
function gcuLoad(){if(!GCU.loaded)GCU.loaded=gcuIdb('get').then(v=>{if(!GCU.files&&v&&v.files&&Date.now()-v.at<GCU_DAYS*864e5){GCU.files=v.files.map(x=>new File([x.buf],x.name,{type:x.type||'',lastModified:x.lm||0}));GCU.from=v.from||'';GCU.at=v.at;GCU.ver++}}).catch(()=>{});return GCU.loaded}
/* 같은 날(6시간 안) 넣은 파일은 모아 두고, 그보다 오래된 것은 새로 시작 */
async function gcuAdd(files,from,who){await gcuLoad();const same=GCU.files&&Date.now()-GCU.at<6*36e5,list=(same?GCU.files:[]).slice();
  files.forEach(f=>{if(!list.some(x=>x.name===f.name&&x.size===f.size&&x.lastModified===f.lastModified))list.push(f)});
  GCU.files=list;GCU.from=from;GCU.at=Date.now();GCU.ver++;GCU.done[who]=GCU.ver;
  try{const rec=[];for(const f of list)rec.push({name:f.name,type:f.type,lm:f.lastModified,buf:await f.arrayBuffer()});await gcuIdb('put',{files:rec,from,at:GCU.at})}catch(e){console.warn(e)}}
function gcuClear(){GCU.files=null;GCU.from='';GCU.at=0;GCU.ver++;gcuIdb('del')}
/* 파일이 세원 것인지: 시트 이름이 「세원」으로 시작하는 게 「삼우」「대한전선」보다 많으면 세원 */
async function gcuIsSewon(f){if(GCU.tag.has(f))return GCU.tag.get(f);let a=0,b=0;try{(await pyRows(f)).forEach(x=>{const n=String(x.name||'').trim();if(/^세원/.test(n))a++;else if(/^(삼우|대한전선)/.test(n))b++})}catch{}const v=a>b;GCU.tag.set(f,v);return v}
async function gcuPick(files,who){const r=[];for(const f of files)if((await gcuIsSewon(f))===(who==='py'))r.push(f);return r}
function gcuOther(all,used){const o=all.filter(f=>!used.includes(f));return o.length?` · ${o.map(f=>f.name).join(', ')}는 다른 회사 화면에서 씀`:''}
function gcuLabel(files,n){const d=new Date(GCU.at);return`✓ ${GCU.from} 화면에서 넣은 가치업 같이 씀 (${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}) · ${files.map(f=>f.name).join(', ')} · ${n}명`}
/* 가치업이 비어 있는 화면이고 모아 둔 파일 중 이 화면 것이 있으면 넣기 시작하고 true (넣은 뒤 화면을 다시 그림) */
function gcuAuto(who){if(GCU.busy)return false;if(!GCU.loaded){gcuLoad().then(()=>{if(GCU.files)(who==='py'?renderPayView:renderSwView)()});return false}
  const pl=who==='sw'?swPlantNow():'',dk=who+pl;if(!GCU.files||GCU.done[dk]===GCU.ver||Date.now()-GCU.at>GCU_DAYS*864e5)return false;
  if(who==='sw'&&(swBusy||swGenBusy))return false;
  GCU.done[dk]=GCU.ver;GCU.busy=true;const off=new Set(pl?gcuOffGet()[pl]||[]:[]),fs=GCU.files.filter(f=>!off.has(gcuSig(f)));
  gcuPick(fs,who).then(mine=>{if(!mine.length){GCU.busy=false;(who==='py'?renderPayView:renderSwView)();return}return who==='py'?pyLoadG(mine,true):swLoadGUi(mine,true,pl)}).catch(e=>console.warn(e)).finally(()=>{GCU.busy=false});return true}
// ===== v202: 직원 상세에 옷 사이즈(상의·하의·안전화) — 피복 관리 기본 사이즈(erp_uniform_sizes)와 같은 칸 =====
let empSizeOrig=null;
function empSizeShow(){show($('empSizeBox'),true)} // v207: 모든 회사
async function empSizeLoad(id){empSizeOrig=null;['empSizeTop','empSizeBottom','empSizeShoe'].forEach(k=>$(k).value='');show($('empSizeNote'),false);empSizeShow();if(!id)return;
  let s=uniSizes.get(id);
  if(!s){const {data,error}=await sb.from('erp_uniform_sizes').select('employee_id,top_size,bottom_size,shoe_size,note').eq('employee_id',id).maybeSingle();if(error){show($('empSizeNote'),true);return}s=data||null;if(s)uniSizes.set(id,s)}
  if($('empId').value!==id)return;empSizeOrig=s||{};$('empSizeTop').value=s?.top_size||'';$('empSizeBottom').value=s?.bottom_size||'';$('empSizeShoe').value=s?.shoe_size||''}
async function empSizeSave(id,site){ // v207: 모든 회사
  const v={top_size:$('empSizeTop').value.trim()||null,bottom_size:$('empSizeBottom').value.trim()||null,shoe_size:$('empSizeShoe').value.trim()||null};
  const o=empSizeOrig||{};if((o.top_size||null)===v.top_size&&(o.bottom_size||null)===v.bottom_size&&(o.shoe_size||null)===v.shoe_size)return;
  const row={employee_id:id,...v,note:o.note??null}; // 메모는 피복 관리에서 적은 그대로 둠
  const {data,error}=await sb.from('erp_uniform_sizes').upsert(row,{onConflict:'employee_id'}).select().single();
  if(error){alert('직원 정보는 저장됐지만 옷 사이즈 저장 실패: '+error.message);return}
  uniSizes.set(id,data||row)}
$('site').addEventListener('change',empSizeShow);

// ===== v203: 입사지원서 내려받기 — 사용자가 준 「가나안산업 입사지원서.xls」의 「가나안」 시트, 「시온산업 입사지원서.xls」의 「시온 이력서」 시트를
// 칸·모양·로고 그대로 틀(public/tpl/apply-canaan.xlsx, apply-zion.xlsx)로 두고 빈칸에 ERP 정보만 채움. 한 사람 = 시트 한 장.
// 사용자 결정(12-15): 삼우1·2공장·석문 = 시온, 세원·대한전선·충주 = 가나안 / 주민번호 전체 / 만 나이 / 맨 아래 날짜 = 내려받는 날 / 근무이력은 줄마다 경력 칸 한 줄(최대 5줄)
const APF_ZION_SITES=['삼우1공장','삼우2공장','석문'];
function apfCoOf(e){return APF_ZION_SITES.includes(siteOf(e))?'시온':'가나안'}
function apfXml(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')}
function apfSetCell(xml,ref,val){ // 틀의 칸 모양(s) 그대로 두고 글자만 넣음
  const re=new RegExp(`<c r="${ref}"([^>]*?)(/>|>[\\s\\S]*?</c>)`);const m=xml.match(re);if(!m)return xml;
  const st=(m[1].match(/\ss="\d+"/)||[''])[0];
  return xml.replace(re,`<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${apfXml(val)}</t></is></c>`)}
function apfAge(rrn,now){const d=String(rrn||'').replace(/\D/g,'');if(d.length<7)return '';const g=+d[6];const cen=[1,2,5,6].includes(g)?1900:[3,4,7,8].includes(g)?2000:[9,0].includes(g)?1800:0;if(!cen)return '';
  const y=cen+ +d.slice(0,2),mo=+d.slice(2,4),dd=+d.slice(4,6);if(!mo||mo>12||!dd)return '';let a=now.getFullYear()-y;if(now.getMonth()+1<mo||(now.getMonth()+1===mo&&now.getDate()<dd))a--;return a>=0&&a<120?a+'세':''}
function apfDot(d){const m=String(d||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[1]}.${m[2]}.${m[3]}`:String(d||'')}
async function apfPhoto(url){ // 사진 칸(A6:D12) 비율로 가운데 잘라 JPEG
  if(!url)return null;try{const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw new Error(r.status);const bmp=await createImageBitmap(await r.blob());
    const W=408,H=525,cv=document.createElement('canvas');cv.width=W;cv.height=H;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,W,H);
    const k=Math.max(W/bmp.width,H/bmp.height),sw=W/k,sh=H/k;g.drawImage(bmp,(bmp.width-sw)/2,(bmp.height-sh)/2,sw,sh,0,0,W,H);if(bmp.close)bmp.close();
    const b=await new Promise(ok=>cv.toBlob(ok,'image/jpeg',0.9));return b?new Uint8Array(await b.arrayBuffer()):null}catch(err){console.warn('입사지원서 사진 실패',url,err);return null}}
function apfWriteDate(e,now){const k=isoParts(e.hire_date)?addDaysISO(e.hire_date,-1):'';const p=isoParts(k);return p?new Date(p.y,p.m-1,p.d):now} // v208: 작성일 = 입사일 전날 (입사일 없으면 오늘)
function apfValues(e,sz,now){const v={F3:apfDot(e.hire_date),F4:e.department||'',I6:e.name||'',Q6:e.phone||'',G9:e.resident_no||'',Q9:apfAge(e.resident_no,now),I11:dormAddressOf(e)||e.address||'', /* v210: 현주소 = 기숙사 주소(직원 상세 「기숙사 주소」, 없으면 주소 칸의 기숙사 이름), 기숙사 안 쓰면 원래 주소 */
    B31:sz?.top_size||'',D31:sz?.bottom_size||'',E33:sz?.shoe_size||'',O33:e.account_no||'',
    A37:(w=>`${w.getFullYear()} 년      ${String(w.getMonth()+1).padStart(2,'0')}      월      ${String(w.getDate()).padStart(2,'0')}      일`)(apfWriteDate(e,now))};
  const bk=[e.bank,e.account_holder].map(x=>String(x||'').trim());if(bk[0]||bk[1])v.O32=`${bk[0]} / ${bk[1]}`;
  const lines=String(e.work_history||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);if(lines.length>5)lines.splice(4,lines.length-4,lines.slice(4).join(', '));
  lines.forEach((x,i)=>v['B'+(22+i)]=x);return v}
async function apfBuild(list,coPick){await pyZipLib();const now=new Date();
  const ids=list.map(e=>e.id);const sizes=new Map();
  try{const {data,error}=await sb.from('erp_uniform_sizes').select('employee_id,top_size,bottom_size,shoe_size').in('employee_id',ids);if(error)throw error;(data||[]).forEach(r=>sizes.set(r.employee_id,r))}catch(err){console.warn('옷 사이즈 못 읽음',err);ids.forEach(id=>{if(uniSizes?.has?.(id))sizes.set(id,uniSizes.get(id))})}
  const byCo={};list.forEach(e=>{const co=coPick||apfCoOf(e);(byCo[co]=byCo[co]||[]).push(e)});
  const files=[];
  for(const co of Object.keys(byCo)){
    const res=await fetch(`tpl/${co==='시온'?'apply-zion':'apply-canaan'}.xlsx?v=erp206`);if(!res.ok)throw new Error('입사지원서 틀 파일을 불러오지 못했습니다. 새로고침 후 다시 해 주세요.');
    const zip=await JSZip.loadAsync(await res.arrayBuffer());
    {const st=await zip.file('xl/styles.xml').async('string');zip.file('xl/styles.xml',st.replace(/FF99CCFF/g,'FFD4E8FD'))} // v208: 칸 제목 파란색을 더 연하게, v215: 조금 더 연하게(#BBDBFB → #D4E8FD)
    const sheet0=await zip.file('xl/worksheets/sheet1.xml').async('string'),draw0=await zip.file('xl/drawings/drawing1.xml').async('string'),drel0=await zip.file('xl/drawings/_rels/drawing1.xml.rels').async('string');
    let wb=await zip.file('xl/workbook.xml').async('string'),wbRels=await zip.file('xl/_rels/workbook.xml.rels').async('string'),ct=await zip.file('[Content_Types].xml').async('string');
    const used=new Set(),sheets=[],rels=[],names=[];let n=0;
    for(const e of byCo[co]){n++;
      let nm=safeExcelSheetName(e.name||('직원'+n)).replace(/'/g,'');const base=nm;let k=2;while(used.has(nm))nm=(base.slice(0,27)+' ('+(k++)+')');used.add(nm);
      let x=sheet0;const vals=apfValues(e,sizes.get(e.id),now);for(const [r,val] of Object.entries(vals))x=apfSetCell(x,r,val);
      if(n>1)x=x.replace('tabSelected="1"','tabSelected="0"');
      x=x.replace(/<pageSetUpPr fitToPage="[^"]*"\/>/,'<pageSetUpPr fitToPage="1"/>'); // v204: 인쇄 A4 한 장에 맞춤(가로1·세로1, 틀에 이미 있는 값)
      let d=draw0,dr=drel0;const ph=await apfPhoto(e.photo_url);
      if(ph){zip.file(`xl/media/apf_photo${n}.jpeg`,ph);dr=dr.replace('</Relationships>',`<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="/xl/media/apf_photo${n}.jpeg" Id="rIdApf"/></Relationships>`);
        d=d.replace('</wsDr>',`<twoCellAnchor editAs="oneCell"><from><col>0</col><colOff>28575</colOff><row>5</row><rowOff>28575</rowOff></from><to><col>3</col><colOff>295275</colOff><row>11</row><rowOff>209550</rowOff></to><pic><nvPicPr><cNvPr id="${100+n}" name="사진 ${n}" descr=""/><cNvPicPr><a:picLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></cNvPicPr></nvPicPr><blipFill><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rIdApf"/><a:stretch xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:fillRect/></a:stretch></blipFill><spPr><a:xfrm xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:off x="28575" y="0"/><a:ext cx="1219200" cy="1571625"/></a:xfrm><a:prstGeom xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" prst="rect"><a:avLst/></a:prstGeom></spPr></pic><clientData/></twoCellAnchor></wsDr>`)}
      zip.file(`xl/worksheets/sheet${n}.xml`,x);zip.file(`xl/worksheets/_rels/sheet${n}.xml.rels`,`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="/xl/drawings/drawing${n}.xml" Id="rId1"/></Relationships>`);
      zip.file(`xl/drawings/drawing${n}.xml`,d);zip.file(`xl/drawings/_rels/drawing${n}.xml.rels`,dr);
      sheets.push(`<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${apfXml(nm)}" sheetId="${n}" state="visible" r:id="rIdS${n}"/>`);
      rels.push(`<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet${n}.xml" Id="rIdS${n}"/>`);
      names.push(`<definedName name="_xlnm.Print_Area" localSheetId="${n-1}">'${apfXml(nm)}'!$A$1:$T$38</definedName>`);
      if(n>1)ct=ct.replace('</Types>',`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`)}
    if(!/Extension="jpeg"/.test(ct))ct=ct.replace('</Types>','<Default Extension="jpeg" ContentType="image/jpeg"/></Types>');
    wb=wb.replace(/<sheets>[\s\S]*?<\/sheets>/,`<sheets>${sheets.join('')}</sheets>`).replace(/<definedNames>[\s\S]*?<\/definedNames>/,`<definedNames>${names.join('')}</definedNames>`).replace(/firstSheet="\d+"/,'firstSheet="0"');
    wbRels=wbRels.replace(/<Relationship [^>]*relationships\/worksheet"[^>]*\/>/g,'').replace('</Relationships>',rels.join('')+'</Relationships>');
    zip.file('xl/workbook.xml',wb);zip.file('xl/_rels/workbook.xml.rels',wbRels);zip.file('[Content_Types].xml',ct);
    const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const ymd=`${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}`;
    const coName=co==='시온'?'시온산업':'가나안산업';
    files.push({blob,name:byCo[co].length===1?`${byCo[co][0].name||'직원'} 입사지원서.xlsx`:`${byCo[co][0].name||'직원'} 외 ${byCo[co].length-1}명 입사지원서.xlsx`})} // v208: 파일 이름 = 이름 입사지원서
  return files}
function apfSave(files){files.forEach((f,i)=>setTimeout(()=>{const url=URL.createObjectURL(f.blob);const a=document.createElement('a');a.href=url;a.download=f.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000)},i*600))}
async function apfRun(list,coPick,btn){const old=btn.textContent;btn.disabled=true;btn.textContent='만드는 중...';
  try{apfSave(await apfBuild(list,coPick))}catch(err){alert('입사지원서 만들기 실패: '+(err.message||err))}finally{btn.disabled=false;btn.textContent=old}}
let apfSel=new Set();
function apfPool(){const term=$('apfTerm').checked,q=$('apfSearch').value.replace(/\s+/g,'');return employees.filter(inCompany).filter(e=>term||!isTerminated(e)).filter(e=>!q||String(e.name||'').replace(/\s+/g,'').includes(q)).sort((a,b)=>siteOf(a).localeCompare(siteOf(b),'ko')||String(a.name||'').localeCompare(String(b.name||''),'ko'))}
function apfDraw(){const pool=apfPool(),co=$('apfCo').value;const all=pool.length&&pool.every(e=>apfSel.has(e.id));
  $('apfList').innerHTML=pool.length?`<label class="apf-all"><input type="checkbox" data-apf-all ${all?'checked':''}> 보이는 사람 모두 (${pool.length}명)</label>`+pool.map(e=>{const c=co||apfCoOf(e);return `<label><input type="checkbox" data-apf="${esc(e.id)}" ${apfSel.has(e.id)?'checked':''}> ${esc(e.name||'')} <small>${esc(siteOf(e))}${e.department?' · '+esc(e.department):''}${isTerminated(e)?' · 퇴사':''}${e.photo_url?'':' · 사진 없음'}</small><span class="apf-co${c==='시온'?' z':''}">${c==='시온'?'시온산업':'가나안산업'}</span></label>`}).join(''):'<p class="bulk-help">보이는 직원이 없습니다.</p>';
  $('apfMsg').textContent=apfSel.size?`${apfSel.size}명 고름`:'';$('apfGo').disabled=!apfSel.size}
function apfOpen(){apfSel=new Set();$('apfSearch').value='';$('apfCo').value='';$('apfTerm').checked=false;apfDraw();show($('apfModal'))}
$('apfBtn').onclick=apfOpen;$('apfClose').onclick=$('apfCancel').onclick=()=>show($('apfModal'),false);
$('apfSearch').oninput=apfDraw;$('apfCo').onchange=apfDraw;$('apfTerm').onchange=apfDraw;
$('apfList').onchange=ev=>{const t=ev.target;if(t.matches('[data-apf-all]')){apfPool().forEach(e=>t.checked?apfSel.add(e.id):apfSel.delete(e.id))}else if(t.dataset.apf){const e=employees.find(x=>String(x.id)===t.dataset.apf);if(e)t.checked?apfSel.add(e.id):apfSel.delete(e.id)}apfDraw()};
$('apfGo').onclick=()=>{const list=employees.filter(e=>apfSel.has(e.id));if(list.length)apfRun(list,$('apfCo').value,$('apfGo'))};
$('apfOneBtn').onclick=()=>{if(currentEmployee)apfRun([currentEmployee],'',$('apfOneBtn'))};
// ----- v212: 공유달력 → 휴대폰 달력(위젯) 연결 링크 + 설치 체크리스트 -----
(()=>{
  const cfUrl=f=>location.origin+'/cal/'+f.token+'.ics';
  const cfWhen=s=>{if(!s)return'';const d=new Date(s);if(isNaN(d))return'';const p=n=>String(n).padStart(2,'0');return `${d.getMonth()+1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`};
  let cfFeeds=[],cfInfo=null;
  const msg=(t,bad)=>{const m=$('calFeedMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad)};
  function drawSites(){
    const sel=$('calFeedSite'),lock=cfInfo?.lockedSite||lockedSite;
    const opts=lock?[lock]:['전체',...COMPANIES];
    const want=lock||(currentCompany!=='전체'?currentCompany:'전체');
    sel.innerHTML=opts.map(o=>`<option value="${esc(o)}"${o===want?' selected':''}>${esc(o==='전체'?'전체 회사':o)}</option>`).join('');
    sel.disabled=!!lock;
  }
  function drawList(){
    const box=$('calFeedList');
    if(!cfFeeds.length){box.innerHTML='<div class="cf-empty">아직 연결된 휴대폰이 없어요.</div>';return}
    box.innerHTML=cfFeeds.map(f=>`<div class="cf-row"><div class="cf-who"><b>${esc(f.label||f.account_name||'')}</b><small>${f.include_adv?'<b class="cf-advtag">💰 가불 포함</b> · ':''}${esc(f.site==='전체'?'전체 회사':f.site)} · 만든 사람 ${esc(f.account_name||'')} · ${esc(cfWhen(f.created_at))}</small></div><span class="cf-state ${f.last_used_at?'ok':''}">${f.last_used_at?'✓ 받아 감 '+esc(cfWhen(f.last_used_at)):'○ 아직 안 받아 감'}</span><div class="cf-btns"><button type="button" class="ghost${f.include_adv?' cf-advon':''}" data-cf-adv="${f.id}" title="이 링크(휴대폰)에 그날 가불도 보이기 — 휴대폰에서 다시 할 것 없음">${f.include_adv?'💰 가불 빼기':'💰 가불 보이기'}</button><button type="button" class="ghost" data-cf-copy="${f.id}">링크 복사</button><button type="button" class="ghost" data-cf-print="${f.id}">체크리스트</button><button type="button" class="danger-outline" data-cf-cut="${f.id}">끊기</button></div></div>`).join('');
  }
  async function load(){
    msg('불러오는 중…');
    try{const d=await api('/api/calfeed/list',{});cfInfo=d;cfFeeds=d.feeds||[];msg('');show($('calFeedAdvL'),true)}catch(e){cfFeeds=[];msg(e.message||'불러오지 못했습니다.',true)}
    drawSites();drawList();
  }
  async function copy(t){try{await navigator.clipboard.writeText(t);return true}catch(e){prompt('아래 링크를 길게 눌러 복사하세요.',t);return false}}
  function printSheet(f){
    const steps=[...$('calFeedSteps').querySelectorAll('li')].map(li=>li.innerText.trim());
    const w=window.open('','_blank');if(!w){alert('팝업이 막혀 있어요. 팝업을 허용해 주세요.');return}
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>공유달력 휴대폰 위젯 설치 체크리스트</title><style>body{font-family:Arial,"Noto Sans KR",sans-serif;margin:24px;color:#111}h1{font-size:22px;margin:0 0 6px}p{margin:4px 0;font-size:14px}.who{display:flex;gap:24px;margin:14px 0;font-size:15px}.who span{border-bottom:1px solid #333;min-width:160px;display:inline-block}.lk{font-family:monospace;font-size:13px;border:1px solid #999;border-radius:6px;padding:8px;word-break:break-all;margin:8px 0}ol{padding-left:0;list-style:none;font-size:15px}li{padding:9px 0;border-bottom:1px solid #ddd}li:before{content:"☐  ";font-size:18px}small{color:#555}</style></head><body><h1>📱 공유달력 휴대폰 위젯 설치 체크리스트</h1><p>가나안ERP 공유달력 일정을 휴대폰 바탕화면 달력 위젯에 보이게 합니다. 보기만 되고 1시간마다 새로 받아 와요.</p><div class="who"><div>이름: <span>${esc(f?.label||'')}</span></div><div>회사: <span>${esc(f?(f.site==='전체'?'전체 회사':f.site):'')}</span></div><div>날짜: <span>${esc(localDateKey(new Date()))}</span></div></div>${f?`<p>연결 링크 (남에게 보여 주지 마세요):</p><div class="lk">${esc(cfUrl(f))}</div>`:''}<ol>${steps.map(s=>`<li>${esc(s)}</li>`).join('')}</ol><p><small>⚠ 링크를 아는 사람은 누구나 그 회사 일정을 볼 수 있어요. 휴대폰을 잃어버리거나 담당자가 바뀌면 ERP 공유달력 → 📱 휴대폰 위젯 → 「끊기」. 앱 글자는 휴대폰마다 조금 다를 수 있어요.</small></p></body></html>`);
    w.document.close();setTimeout(()=>{try{w.focus();w.print()}catch(e){}},300);
  }
  const open=()=>{$('calFeedLabel').value='';$('calFeedAdv').checked=false;show($('calFeedAdvL'),false);drawSites();show($('calFeedModal'));load()};
  const close=()=>show($('calFeedModal'),false);
  $('calFeedBtn').onclick=open;$('calFeedClose').onclick=close;$('calFeedClose2').onclick=close;
  $('calFeedModal').addEventListener('click',e=>{if(e.target===$('calFeedModal'))close()});
  $('calFeedPrint').onclick=()=>printSheet(null);
  $('calFeedCreate').onclick=async()=>{
    const b=$('calFeedCreate');b.disabled=true;msg('만드는 중…');
    try{const f=await api('/api/calfeed/create',{site:$('calFeedSite').value,label:$('calFeedLabel').value,include_adv:!!$('calFeedAdv')?.checked});cfFeeds.push(f);drawList();$('calFeedLabel').value='';const ok=await copy(cfUrl(f));msg(ok?'링크를 만들고 복사했어요. 휴대폰 ICSx⁵에 붙여넣으세요 (아래 체크리스트).':'링크를 만들었어요.')}
    catch(e){msg(e.message||'만들지 못했습니다.',true)}finally{b.disabled=false}
  };
  $('calFeedList').onclick=async e=>{
    const t=e.target.closest('button');if(!t)return;
    const id=t.dataset.cfAdv||t.dataset.cfCopy||t.dataset.cfPrint||t.dataset.cfCut,f=cfFeeds.find(x=>String(x.id)===String(id));if(!f)return;
    if(t.dataset.cfAdv){t.disabled=true;try{const r=await api('/api/calfeed/adv',{id:f.id,on:!f.include_adv});f.include_adv=r.include_adv;drawList();msg(f.include_adv?'이 휴대폰에 그날 가불도 보이게 했어요. 15분~1시간 안에 휴대폰 달력에 들어가요.':'이 휴대폰에서 가불을 뺐어요.')}catch(err){msg(err.message||'바꾸지 못했습니다.',true);t.disabled=false}return}
    if(t.dataset.cfCopy){if(await copy(cfUrl(f)))msg('링크를 복사했어요.');return}
    if(t.dataset.cfPrint){printSheet(f);return}
    if(!confirm(`「${f.label||f.account_name}」 연결을 끊을까요?\n끊으면 그 휴대폰에 더 이상 새 일정이 안 들어가요. (다시 하려면 링크를 새로 만들어야 해요)`))return;
    try{await api('/api/calfeed/revoke',{id:f.id});cfFeeds=cfFeeds.filter(x=>x!==f);drawList();msg('끊었어요.')}catch(err){msg(err.message||'끊지 못했습니다.',true)}
  };
  // 바탕화면 아이콘 꾹 → 「공유달력」 바로가기 (manifest shortcuts: ./?tab=달력)
  // v266: 위젯 「오늘 가불·체크」 제목 → ./?tab=가불 로 바로 가불 화면
  try{const t=new URLSearchParams(location.search).get('tab');if(t==='달력'||t==='가불'){currentTab=t;document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('active',x.dataset.site===t))}}catch(e){}
})();
// ----- v213: 대표님(총괄 「가나안」) 대시보드 「오늘 가불 확인」 + 휴대폰 위젯에 가불 (worker /api/advcheck/*) -----
(()=>{
  const isBoss=()=>!!myAccount; /* 사용자 12-17: 대표님 아니어도 체크 가능 → 로그인한 사람 모두 */
  const W='일월화수목금토',won=n=>Number(n||0).toLocaleString('ko-KR')+'원';
  const dayTxt=d=>{const x=new Date(d+'T00:00:00');return `${x.getMonth()+1}/${x.getDate()} (${W[x.getDay()]})`};
  const hm=s=>{const d=new Date(s);return isNaN(d)?'':String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
  let rows=null,err='',at=0,busy=false;
  function draw(){
    const box=$('advCheckBox');if(!box)return;
    if(!isBoss()||currentTab!=='대시보드'){show(box,false);return}
    show(box,true);
    if(err){box.innerHTML=`<div class="adv-hd"><b>💰 오늘 가불 확인</b><button type="button" class="ghost" data-adv-re>↻</button></div><div class="adv-err">${esc(err)}</div>`;return}
    if(!rows){box.innerHTML='<div class="adv-hd"><b>💰 오늘 가불 확인</b></div><div class="adv-sub">불러오는 중…</div>';return}
    const t=localDateKey(today()),td=rows.filter(r=>r.d===t),old=rows.filter(r=>r.d<t&&!r.checked_at),left=td.filter(r=>!r.checked_at).length+old.length;
    const row=r=>`<label class="adv-row${r.checked_at?' done':''}"><input type="checkbox" data-adv="${esc(r.id)}"${r.checked_at?' checked':''}><span class="adv-who"><b>${esc(r.nm)}</b><small>${r.d<t?esc(dayTxt(r.d))+' · ':''}${esc(r.co)} · ${+String(r.ym).slice(5)}월 공제</small></span><span class="adv-amt">${won(r.a)}</span><span class="adv-st${r.checked_at?' ok':r.d<t?' late':''}">${r.checked_at?'✓ '+esc(r.checked_by||'')+' '+esc(hm(r.checked_at)):'확인 전'}</span></label>`;
    box.innerHTML=`<div class="adv-hd"><b>💰 오늘 가불 확인 · ${esc(dayTxt(t))}</b><span class="adv-cnt${left?'':' zero'}">${left?'확인 안 한 것 '+left+'건':'다 확인함'}</span><button type="button" class="ghost" data-adv-re title="새로 불러오기">↻</button></div>
      ${td.length?td.map(row).join('')+`<div class="adv-sum"><span>오늘 합계 ${td.length}건</span><span>${won(td.reduce((s,r)=>s+r.a,0))}</span></div>`:'<div class="adv-sub">오늘 들어온 가불이 없어요.</div>'}
      ${old.length?`<div class="adv-sec">⚠ 지난날 확인 안 한 가불 ${old.length}건</div>`+old.map(row).join(''):''}`;
  }
  async function load(force){
    if(!isBoss()||busy)return;if(!force&&rows&&Date.now()-at<5000){draw();return}
    busy=true;draw();
    try{const d=await api('/api/advcheck/list',{});rows=d.rows||[];err='';at=Date.now()}catch(e){err=e.message||'불러오지 못했습니다.';rows=null}
    busy=false;draw();
  }
  const rd=renderDashboard;renderDashboard=function(){rd.apply(this,arguments);if(isBoss()&&currentTab==='대시보드')load(false);else show($('advCheckBox'),false)};
  $('advCheckBox').addEventListener('click',e=>{if(e.target.closest('[data-adv-re]'))load(true)});
  $('advCheckBox').addEventListener('change',async e=>{const c=e.target.closest('[data-adv]');if(!c)return;const r=(rows||[]).find(x=>x.id===c.dataset.adv);if(!r)return;
    const on=c.checked;c.disabled=true;
    try{await api('/api/advcheck/set',{id:r.id,on});r.checked_at=on?new Date().toISOString():null;r.checked_by=on?myAccount?.name:null}catch(er){alert(er.message||'저장하지 못했습니다.');c.checked=!on}
    draw()});
  // 가불 탭에서 오늘 가불을 넣고 대시보드로 오면 바로 보이게: 탭 바뀔 때 다시 불러옴
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&currentTab==='대시보드')load(true)});
})();
/* v209: 매일 10시 30분 백업 (계정 관리 화면). DB가 pg_cron으로 매일 01:30 UTC(한국 10:30)에 erp_backup 스키마로 백업.
   새 줄 추가·바뀐 줄 덮어쓰기·지워진 줄은 '지워짐' 표시만. 엑셀은 백업본에서 만듦(가불·기숙사 공제는 읽기 쉬운 시트로 따로).
   PC 자동 백업: 설치 파일(.bat)이 윈도우 예약 작업(매일 10:40)을 만들어 바탕화면 「3. 근로자 급여\ERP백업」에 엑셀을 덮어씀 */
const BK_NAMES={sewon_employees:'직원정보',sewon_contract_history:'근로계약',sewon_calendar_events:'공유달력',sewon_birthday_checks:'생일 체크',erp_pay_months:'급여 저장(가불·기숙사 원본)',erp_pay_hist:'지난 급여파일 값',erp_departments:'부서',erp_uniform_items:'피복 품목',erp_uniform_sizes:'피복 사이즈',erp_interview_db:'면접DB',erp_signatures:'서명',erp_doc_folders:'서류양식 폴더',erp_doc_forms:'서류양식',erp_accounts:'계정',erp_user_access:'계정 회사',erp_cal_feeds:'휴대폰 달력 링크',erp_adv_checks:'가불 확인 체크',erp_todo:'체크리스트',erp_link_state:'가나안요청 연동 상태',erp_link_records:'가나안요청 연동 기록',erp_link_name_map:'가나안요청 이름 맞춤',erp_interview_companies:'면접 회사',파일목록:'사진·서류 파일목록'};
/* v242: 직원 목록 시트 (직원정보 표를 읽기 쉬운 칸 이름으로) */
const BK_EMP=[['site','소속'],['name','성명'],['gender','성별'],['nationality','내/외국인'],['department','부서'],['hourly_wage','시급'],['visa','비자'],['resident_no','주민번호'],['phone','전화번호'],['address','주소'],['interview_route','면접경로'],['locker_room','락커룸'],['tax_type','4대보험/3.3%'],['work_history','근무이력'],['hire_date','입사일'],['handover_date','인계일'],['termination_date','퇴사일'],['employment_status','재직상태'],['bank','은행'],['account_no','계좌번호'],['account_holder','예금주'],['notes','특이사항'],['photo_url','사진 파일'],['id_doc_path','신분증 파일']];
const BK_ADV=[['ym','공제월'],['co','업체'],['nm','성명'],['d','지급일'],['a','가불금'],['bank','은행'],['acct','계좌번호'],['acm','계좌 메모'],['ded','구분'],['m','비고']];
const BK_ROOM=[['ym','공제월'],['co','업체'],['nm','방'],['n','인실'],['rent','월세'],['gas','가스'],['elec','전기'],['water','수도'],['mg','관리비'],['stay','숙소이용료'],['sup','지원비'],['who','사는 사람']];
let bkStat=null,bkErr='',bkBusy=false;
const bkT=s=>s?fmtDT(s):'',bkF=s=>{if(!s)return'';const d=new Date(s);return ymdLocal(d)+' '+String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')};
const bkName=t=>BK_NAMES[t]||(/^erp_v(\d+)_/.test(t)?`작업기록 v${RegExp.$1}`:/^erp_backup/.test(t)?'백업 기록':`기타 표 ${String(t).replace(/^(erp|sewon)_/,'')}`);/* v257: 영어 표 이름 안 보이게 */
async function bkLoad(){try{bkStat=await api('/api/backup/status',{});bkErr=''}catch(e){bkStat=null;bkErr=e.message||String(e)}}
function bkNext(){const n=new Date(),k=new Date(n.getTime()+9*3600e3);let t=Date.UTC(k.getUTCFullYear(),k.getUTCMonth(),k.getUTCDate(),1,30);if(t<=n.getTime())t+=864e5;return new Date(t)}
async function bkRender(){const box=$('bkBox');if(!box)return;if(myAccount?.role!=='관리자'){show(box,false);return}show(box,true);
  if(!bkStat&&!bkErr)await bkLoad();const el=$('bkInfo');
  if(bkErr){el.innerHTML=`<p class="bk-bad">${esc(bkErr)}</p>`;return}
  const runs=bkStat.runs||[],last=runs[0],tb=bkStat.tables||[],alive=tb.reduce((s,x)=>s+(+x.alive||0),0),gone=tb.reduce((s,x)=>s+(+x.deleted||0),0);
  const cronOk=bkStat.cron&&bkStat.cron.active!==false;
  el.innerHTML=`<div class="bk-sum"><span><b>마지막 백업</b> ${last?esc(bkT(last.finished_at||last.started_at))+' · '+esc(last.by_who||''):'아직 없음'}</span><span><b>다음 자동 백업</b> ${cronOk?esc(bkT(bkNext().toISOString())):'<em class="bk-bad">꺼져 있음</em>'}</span><span><b>백업된 것</b> 표 ${tb.length}개 · ${alive.toLocaleString()}줄${gone?` · 지워짐 표시 ${gone.toLocaleString()}줄`:''}</span></div>
  ${runs.length?`<table class="bk-runs"><thead><tr><th>백업 시각</th><th>이름</th><th>신규</th><th>바뀜</th><th>지워짐</th></tr></thead><tbody>${runs.slice(0,7).map(r=>`<tr><td>${esc(bkT(r.finished_at||r.started_at))}${r.finished_at?'':' <em class="bk-bad">미완료</em>'}</td><td>${esc(r.by_who||'')}</td><td>${r.added??''}</td><td>${r.changed??''}</td><td>${r.deleted??''}</td></tr>`).join('')}</tbody></table>`:''}`}
async function bkRunNow(){if(bkBusy)return;bkBusy=true;const b=$('bkNow'),o=b.textContent;b.disabled=true;b.textContent='백업 중…';
  try{const r=await api('/api/backup/run',{});await bkLoad();bkRender();alert(`백업했습니다. 신규 ${r['추가']}줄 · 바뀜 ${r['바뀜']}줄 · 지워짐 ${r['지워짐']}줄`)}catch(e){alert('백업 실패: '+e.message)}finally{bkBusy=false;b.disabled=false;b.textContent=o}}
/* 백업 줄 → 가불·기숙사 공제 읽기 쉬운 줄 */
function bkGbRows(payRows){const adv=[],room=[];(payRows||[]).forEach(r=>{const d=r.data||{},site=String(d.site||'');if(!site.startsWith('공제·'))return;const co=site.slice(3),ym=d.ym||'',st=r.deleted_at?'지워짐 '+bkT(r.deleted_at):'',dd=d.data||{};
  (dd.adv||[]).forEach(x=>adv.push({...x,ym,co,ded:x.ded?'공제':'',_st:st}));
  (dd.rooms||[]).forEach(x=>room.push({...x,ym,co,who:(x.m||[]).map(p=>p.nm).filter(Boolean).join(', '),_st:st}))});
  const so=(a,b)=>String(b.ym).localeCompare(String(a.ym))||String(a.co).localeCompare(String(b.co));return{adv:adv.sort(so),room:room.sort(so)}}
const bkCell=v=>v==null?'':typeof v==='object'?(s=>s.length>32000?s.slice(0,32000)+'…(잘림)':s)(JSON.stringify(v)):typeof v==='string'&&v.length>32000?v.slice(0,32000)+'…(잘림)':v;
async function bkFetchAll(onStep){const st=await api('/api/backup/status',{});const out=[];for(const t of st.tables||[]){onStep&&onStep(t.tbl);out.push({tbl:t.tbl,rows:await api('/api/backup/rows',{tbl:t.tbl})})}return{st,tabs:out}}
/* v244: 백업 엑셀 만들기 (받기·PC 폴더 저장 같이 씀) */
async function bkBuild(onStep){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다. 인터넷 연결 후 다시 해주세요.');
    const {st,tabs}=await bkFetchAll(onStep);if(!tabs.length)throw new Error('백업본이 비어 있습니다. 「지금 백업하기」를 먼저 눌러 주세요.');
    onStep&&onStep(null);const wb=new ExcelJS.Workbook();wb.creator='가나안ERP';const used=new Set();
    const nm=n=>{let s=safeExcelSheetName(n).slice(0,28),k=s,i=2;while(used.has(k))k=s+'_'+i++;used.add(k);return k};
    const sheet=(name,head,rows)=>{const ws=wb.addWorksheet(nm(name),{views:[{state:'frozen',ySplit:1}]});ws.addRow(head);ws.getRow(1).font={bold:true};rows.forEach(r=>ws.addRow(r));head.forEach((h,i)=>{ws.getColumn(i+1).width=Math.min(40,Math.max(8,String(h).length*2+2))});return ws};
    const last=(st.runs||[])[0];
    sheet('요약',['표','이름','있는 줄','지워짐 표시','마지막 바뀜'],(st.tables||[]).map(t=>[t.tbl,bkName(t.tbl),+t.alive||0,+t.deleted||0,bkF(t.last_changed)])).addRow(['마지막 백업',last?bkF(last.finished_at||last.started_at):'']);
    const pay=tabs.find(t=>t.tbl==='erp_pay_months'),g=bkGbRows(pay&&pay.rows);
    {const emp=tabs.find(t=>t.tbl==='sewon_employees'),er=(emp?emp.rows:[]),live=new Set(employees.map(e=>String(e.id)));
     if(employees.length){/* v250: 직원 목록 「엑셀 내보내기」와 같은 모양 (회사 → 재직 입사일순 → 퇴사) */
       const L=employees.slice().sort((a,b)=>String(siteOf(a)).localeCompare(String(siteOf(b)),'ko')||(isTerminated(a)-isTerminated(b))||String(a.hire_date||'').localeCompare(String(b.hire_date||''))||String(a.name||'').localeCompare(String(b.name||''),'ko'));
       if(!calendarEvents.length&&!calendarLoadError){try{await loadCalendarEvents(true)}catch(e){}}
       await buildEmployeeExcel(L,nm('직원 목록'),(i,n)=>{if(onStep&&(i%10===0||i===n))onStep('직원 목록 '+i+'/'+n)},wb);used.add('근로계약서이력')}
     const gone=er.filter(r=>r.deleted_at||!live.has(String((r.data||{}).id))).filter(r=>employees.length?r.deleted_at:true);
     if(gone.length||!employees.length)sheet(employees.length?'지워진 직원':'직원 목록',[...BK_EMP.map(c=>c[1]),'백업 상태'],gone.map(r=>[...BK_EMP.map(([k])=>bkCell((r.data||{})[k])),r.deleted_at?'지워짐 '+bkF(r.deleted_at):'']))}
    {/* v250: 가불 = 「가불대장」(가불자 명단) 모양 그대로, 지워진 달은 비고에 표시 */
     const ar=g.adv.slice().sort((a,b)=>String(a.ym).localeCompare(String(b.ym))||String(a.d||'').localeCompare(String(b.d||''))).map(x=>({...x,ded:!!x.ded,m:[x.m,x._st].filter(Boolean).join(' ')}));
     gbAdvSheet(wb,ar,nm('가불'))}
    sheet('기숙사 공제',[...BK_ROOM.map(c=>c[1]),'백업 상태'],g.room.map(x=>[...BK_ROOM.map(([k])=>bkCell(x[k])),x._st]));
    tabs.forEach(({tbl,rows})=>{const cols=[];const seen=new Set();rows.forEach(r=>Object.keys(r.data||{}).forEach(k=>{if(!seen.has(k)){seen.add(k);cols.push(k)}}));
      sheet(bkName(tbl),['백업 상태','처음 백업','마지막 바뀜',...cols],rows.map(r=>[r.deleted_at?'지워짐 '+bkF(r.deleted_at):'',bkF(r.first_at),bkF(r.changed_at),...cols.map(k=>bkCell((r.data||{})[k]))]))});
    const buf=await wb.xlsx.writeBuffer();return{buf,st,tabs}}
async function bkExcel(){const b=$('bkXlsx'),o=b.textContent;b.disabled=true;
  try{const {buf}=await bkBuild(t=>b.textContent=t?`받는 중… ${bkName(t)}`:'엑셀 만드는 중…');
    const url=URL.createObjectURL(new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
    const a=document.createElement('a');a.href=url;a.download=`가나안ERP_백업_${ymdLocal(new Date())}.xlsx`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500)}
  catch(e){alert('백업 엑셀 실패: '+e.message)}finally{b.disabled=false;b.textContent=o}}
async function bkPcFile(){/* v240: 백업 폴더를 ERP에서 먼저 적음 (설치 때 폴더 창이 안 떠도 그 폴더로) */
  const KEY='erp-bk-folder';let last='';try{last=localStorage.getItem(KEY)||''}catch(e){}
  const dir=prompt('백업 엑셀을 저장할 컴퓨터 폴더를 적어 주세요.\n(파일 탐색기 위쪽 주소줄을 복사해서 붙여 넣으면 됩니다)\n예: 바탕화면\\3. 근로자 급여\\ERP백업   또는   D:\\ERP백업',last||'바탕화면\\3. 근로자 급여\\ERP백업');
  if(dir==null)return;const f=dir.trim().replace(/^"+|"+$/g,'');if(!f){alert('폴더를 적어 주세요.');return}
  if(!/^바탕화면/.test(f)&&!/^[A-Za-z]:[\\/]/.test(f)&&!/^\\\\/.test(f)){alert('폴더는 「바탕화면\\…」 이나 「C:\\…」처럼 적어 주세요.');return}
  if(/['\r\n]/.test(f)){alert('폴더 이름에 작은따옴표(\')는 쓸 수 없어요.');return}
  try{localStorage.setItem(KEY,f)}catch(e){}
  const b=$('bkPc'),o=b.textContent;b.disabled=true;b.textContent='만드는 중…';
  try{const {token}=await api('/api/backup/pc-token',{});const r=await fetch('erp-backup-pc.txt',{cache:'no-store'});if(!r.ok)throw new Error('설치 파일 틀을 못 불러왔습니다 ('+r.status+')');
    const names=Object.entries(BK_NAMES).map(([k,v])=>`  '${k}' = '${v.replace(/'/g,"''")}'`).join('\r\n');
    const txt=(await r.text()).replace(/\r?\n/g,'\r\n').replace('__URL__',location.origin+'/api/backup/pc').replace('__TOKEN__',token).replace('__NAMES__',names).replace('__EMPCOLS__',BK_EMP.map(([k,v])=>`@('${k}','${v}')`).join(', ')).replace('__FOLDER__',()=>f);
    const url=URL.createObjectURL(new Blob([txt],{type:'application/octet-stream'}));const a=document.createElement('a');a.href=url;a.download='ERP_backup_install.bat';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
    alert(`받은 ERP_backup_install.bat 을 이 컴퓨터에서 두 번 눌러 실행하세요.\n백업 폴더: ${f}\n(폴더 고르기 창이 뜨면 거기서 바꿀 수 있고, 그냥 닫으면 위 폴더에 저장합니다)\n매일 10시 40분에 그 폴더에 엑셀을 덮어씁니다.\n\n이 파일에는 백업 열쇠가 들어 있으니 다른 사람에게 보내지 마세요.`)}
  catch(e){alert('설치 파일 만들기 실패: '+e.message)}finally{b.disabled=false;b.textContent=o}}
if($('bkNow')){$('bkNow').onclick=bkRunNow;$('bkXlsx').onclick=bkExcel;$('bkPc').onclick=bkPcFile}
// ===== v216: 서류 체크에서 직원을 골라 작성한 근로계약서·기숙사 계약서 사진을 문자로 보내기 (무료: 휴대폰 문자앱/공유 창을 한 명씩 열어 줌) =====
var smsSel=new Set(),smsKind='계약',smsPhotoMap=null,smsFileCache=new Map();
const SMS_TPL_KEY='erp_sms_tpl_v216',SMS_SENT_KEY='erp_sms_sent_v216',SMS_LINK_SEC=7*24*3600;
const SMS_DEFAULT={
  '계약':'[{회사}] {이름}님, 작성하신 근로계약서 보내드립니다.',
  '기숙':'[{회사}] {이름}님, 작성하신 기숙사 계약서 보내드립니다.',
  '둘':'[{회사}] {이름}님, 작성하신 근로계약서와 기숙사 계약서 보내드립니다.'};
const SMS_KIND_LABEL={'계약':'근로계약서','기숙':'기숙사 계약서','둘':'근로계약서·기숙사 계약서'};
function smsLoad(k){try{return JSON.parse(localStorage.getItem(k)||'{}')||{}}catch(e){return {}}}
function smsSave(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}
function smsTpl(kind){const t=smsLoad(SMS_TPL_KEY);return String(t[kind]||SMS_DEFAULT[kind]).replace(/\n?\{사진링크\}/g,'')} // v233: 링크 없앰(사진만)
// 계약서 사진 경로(doc_path)는 처음 목록에 안 실려 있어서 서류 화면을 열 때 한 번 더 불러와 계약 이력에 붙임
async function smsLoadPhotos(){
  if(smsPhotoMap===contractRowsByEmployee)return;const map=contractRowsByEmployee;smsPhotoMap=map; // 직원 목록을 다시 불러오면 계약 이력도 새로 만들어지므로 그때 다시 붙임
  try{const {data,error}=await sb.from(CONTRACT_TABLE).select('employee_id,sequence_no,doc_path').not('doc_path','is',null);if(error)throw error;
    (data||[]).forEach(r=>{const rows=map.get(String(r.employee_id||''))||[];const m=rows.find(x=>Number(x.sequence_no)===Number(r.sequence_no));if(m)m.doc_path=r.doc_path});
    renderDocsView()}catch(e){console.warn('v216 계약서 사진 경로 못 불러옴',e);if(smsPhotoMap===map)smsPhotoMap=null}
}
function smsContractPhoto(e){
  const rows=(contractRowsByEmployee.get(String(e.id))||[]).filter(r=>r.doc_path);if(!rows.length)return null;
  const cur=currentContractInfo(e).row;if(cur&&cur.doc_path)return {path:cur.doc_path,seq:cur.sequence_no};
  const r=[...rows].sort((x,y)=>Number(y.sequence_no)-Number(x.sequence_no))[0];return {path:r.doc_path,seq:r.sequence_no};
}
function smsDormPhoto(e){return e.dorm_doc_path?{path:e.dorm_doc_path}:null}
function smsPhotosFor(e,kind){if(smsOne&&smsOne.id===e.id)return [{label:smsOne.label,path:smsOne.path,seq:smsOne.seq}];const out=[];const c=smsContractPhoto(e),d=smsDormPhoto(e);if((kind==='계약'||kind==='둘')&&c)out.push({label:'근로계약서',path:c.path,seq:c.seq});if((kind==='기숙'||kind==='둘')&&d)out.push({label:'기숙사 계약서',path:d.path});return out}
function smsPhone(e){const d=digitsOf(e.phone);return /^01\d{8,9}$/.test(d)?d:''}
function smsCoName(e){return apfCoOf(e)==='시온'?'시온산업':'가나안산업'}
function smsEffKind(e){if(smsOne&&smsOne.id===e.id)return smsOne.kind;if(smsKind!=='둘')return smsKind;const c=smsContractPhoto(e),d=smsDormPhoto(e);return c&&d?'둘':c?'계약':d?'기숙':'둘'}
function smsText(e,links){const k=smsEffKind(e);let t=String(k===smsKind?($('smsText')?.value??smsTpl(k)):smsTpl(k)).replace(/\{이름\}/g,e.name||'').replace(/\{회사\}/g,smsCoName(e));
  const ln=links==null?'':links.length===1?links[0].url:links.map(x=>`${x.label}: ${x.url}`).join('\n');
  if(/\{사진링크\}/.test(t))t=t.replace(/\{사진링크\}/g,ln);else if(ln)t+='\n'+ln;return t.replace(/\n+$/,'')}
function smsWhen(at){const d=new Date(at);if(isNaN(d))return '';const p=n=>String(n).padStart(2,'0');return `${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`}
function smsSentTag(e){const r=smsLoad(SMS_SENT_KEY)[e.id];return r?`<small class="sms-sent-tag" title="${esc(SMS_KIND_LABEL[r.kind]||'')} 문자">📩 ${esc(smsWhen(r.at))}</small>`:''}
function smsCam(e,kind){return (kind==='계약'?smsContractPhoto(e):smsDormPhoto(e))?' <span class="sms-cam" title="계약서 사진 있음">📷</span>':''}
// v224: 직원 상세 「서류·사진」 탭의 계약서 칸마다 「📩 문자」 (서류 체크 화면의 체크·문자 줄은 뺌)
var smsOne=null; // {id,kind,label,path,seq,key}
function smsTileInfo(e,key){
  if(key==='dorm')return e.dorm_doc_path?{kind:'기숙',label:'기숙사 계약서',path:e.dorm_doc_path,seq:null}:null;
  const m=/^contract:(\d+)$/.exec(key);if(!m)return null;const cr=(contractHistory||[])[Number(m[1])];
  return cr&&cr.id&&cr.doc_path?{kind:'계약',label:'근로계약서',path:cr.doc_path,seq:cr.sequence_no||Number(m[1])+1}:null}
function smsTileBtn(e,key){return smsTileInfo(e,key)?`<button type="button" class="ghost sms-tile-btn" data-tile-sms="${esc(key)}">📩 문자</button>`:''}
function smsTileSent(e,key){const r=smsLoad(SMS_SENT_KEY)[e.id];if(!r||!smsTileInfo(e,key))return '';const at=(r.keys||{})[key];return at?`<small class="sms-tile-sent">📩 ${esc(smsWhen(at))} 문자 보냄</small>`:''}
function smsOpenOne(key){
  const e=currentEmployee;if(!e||!e.id)return;const i=smsTileInfo(e,key);if(!i)return;
  smsOne={id:e.id,key,...i};smsKind=i.kind;smsSel=new Set([e.id]);
  $('smsText').value=smsTpl(smsKind);smsDrawModal();$('smsModal').classList.remove('hidden');smsPrefetch();
}
function smsEmp(id){return (currentEmployee&&currentEmployee.id===id?currentEmployee:null)||employees.find(x=>x.id===id)}
function smsDrawModal(){
  const picked=[...smsSel].map(smsEmp).filter(Boolean);
  $('smsTitle').textContent=smsOne?`📩 ${smsOne.label}${smsOne.seq?' '+smsOne.seq+'차':''} 문자 보내기`:`📩 계약서 문자 보내기 (${picked.length}명)`;
  show($('smsKinds'),!smsOne);
  document.querySelectorAll('[data-smskind]').forEach(b=>b.classList.toggle('on',b.dataset.smskind===smsKind));
  const sent=smsLoad(SMS_SENT_KEY);
  $('smsList').innerHTML=picked.map(e=>{const ph=smsPhone(e),r=sent[e.id],ps=smsPhotosFor(e,smsKind);
    const need=smsKind==='둘'?['근로계약서','기숙사 계약서']:[SMS_KIND_LABEL[smsKind]];const miss=need.filter(n=>!ps.some(p=>p.label===n)).filter(n=>n!=='기숙사 계약서'||e.uses_dorm||smsKind==='기숙');
    const info=ps.length?ps.map(p=>`📷 ${esc(p.label)}${p.seq?' '+esc(p.seq)+'차':''}`).join(' · '):'';
    return `<div class="sms-row"><div class="sms-who"><b>${esc(e.name)}</b> <small>${ph?esc(fmtPhone(ph)):'<span class="b no">번호 없음</span>'} · ${esc(siteOf(e))}</small><small class="sms-need">${info}${miss.length?`${info?' · ':''}<span class="sms-miss">${esc(miss.join(', '))} 사진 없음</span>`:''}${r?` · <span class="sms-done">✓ 보냄 ${esc(smsWhen(r.at))}</span>`:''}</small></div><div class="sms-btns">${ps.length?`<button type="button" class="primary" data-smsphoto="${esc(e.id)}">🖼 사진 보내기</button>`:''}</div></div>`}).join('')||'<p class="muted">고른 사람이 없습니다.</p>';
}
function smsMark(e,how){const s=smsLoad(SMS_SENT_KEY),at=new Date().toISOString(),keys=(s[e.id]&&s[e.id].keys)||{};if(smsOne&&smsOne.id===e.id)keys[smsOne.key]=at;s[e.id]={kind:smsEffKind(e),how,at,keys};smsSave(SMS_SENT_KEY,s)}
async function smsCopyText(t){try{await navigator.clipboard.writeText(t);return true}catch(err){const x=document.createElement('textarea');x.value=t;document.body.appendChild(x);x.select();let ok=false;try{ok=document.execCommand('copy')}catch(y){}x.remove();return ok}}
const smsMobile=()=>/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
async function smsSendLink(id,btn){
  const e=smsEmp(id);if(!e)return;const ph=smsPhone(e),ps=smsPhotosFor(e,smsKind);if(!ph||!ps.length)return;
  const o=btn.textContent;btn.disabled=true;btn.textContent='링크 만드는 중…';
  try{const links=[];for(const p of ps){const {data,error}=await sb.storage.from(PRIVATE_BUCKET).createSignedUrl(p.path,SMS_LINK_SEC);if(error)throw error;links.push({label:p.label,url:data.signedUrl})}
    const body=smsText(e,links);smsMark(e,'링크');
    if(smsMobile()){const ios=/iPhone|iPad|iPod/i.test(navigator.userAgent);location.href=`sms:${ph}${ios?'&':'?'}body=${encodeURIComponent(body)}`}
    else{await smsCopyText(body);alert(`${e.name}님 문자 문구(사진 링크 포함)를 복사했습니다.\n휴대폰 문자나 PC 문자 프로그램에 붙여넣어 ${fmtPhone(ph)} 로 보내세요.\n(링크는 7일 동안만 열립니다)`)}
    smsDrawModal();renderDocsView();if(typeof empDocRender==='function')empDocRender()}
  catch(err){alert('링크를 만들지 못했습니다: '+(err.message||err))}
  finally{btn.disabled=false;btn.textContent=o}
}
async function smsShare(id,btn){
  const e=smsEmp(id);if(!e)return;const ps=smsPhotosFor(e,smsKind);if(!ps.length)return;
  const ph=smsPhone(e);if(ph)smsCopyText(fmtPhone(ph));
  const key=`${id}|${smsKind}`;let files=smsFileCache.get(key);const body=smsText(e,null);
  if(!files){const o=btn.textContent;btn.disabled=true;btn.textContent='사진 받는 중…';
    try{files=[];for(const p of ps){const {data,error}=await sb.storage.from(PRIVATE_BUCKET).download(p.path);if(error)throw error;const ext=(String(p.path).match(/\.(jpe?g|png|webp|heic|pdf)$/i)||['','jpg'])[1].toLowerCase();files.push(new File([data],`${e.name} ${p.label}${p.seq?' '+p.seq+'차':''}.${ext}`,{type:data.type||(ext==='pdf'?'application/pdf':'image/'+(ext==='jpg'?'jpeg':ext))}))}
      smsFileCache.set(key,files)}
    catch(err){alert('사진을 받지 못했습니다: '+(err.message||err));btn.disabled=false;btn.textContent=o;return}
    btn.disabled=false;btn.textContent=o}
  if(!(navigator.canShare&&navigator.canShare({files}))){
    files.forEach(f=>{const u=URL.createObjectURL(f);const a=document.createElement('a');a.href=u;a.download=f.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)});
    await smsCopyText(body);alert('이 기기에서는 사진 바로 공유가 안 돼서 사진을 내려받고 문구를 복사했습니다.\n문자에 사진을 붙이고 문구를 붙여넣어 보내세요.'+(ph?`\n받는 사람: ${fmtPhone(ph)}`:''));smsMark(e,'사진');smsDrawModal();renderDocsView();if(typeof empDocRender==='function')empDocRender();return}
  try{await navigator.share({files,text:body});smsMark(e,'사진');smsDrawModal();renderDocsView();if(typeof empDocRender==='function')empDocRender()}
  catch(err){if(err&&err.name==='AbortError')return;btn.textContent='🖼 한 번 더 누르기'}
}
// v225: 「🖼 사진으로」도 번호로 바로 — 사진을 클립보드에 복사해 두고 그 번호·문구가 채워진 문자앱을 엶 → 입력칸 꾹 눌러 「붙여넣기」하면 사진이 붙음
// (웹에서는 문자앱에 사진 파일을 직접 붙여 여는 방법이 없음. 복사가 안 되는 기기는 예전처럼 공유 창)
var smsPngCache=new Map();
async function smsPngOf(path){
  if(smsPngCache.has(path))return smsPngCache.get(path);
  const pr=(async()=>{const {data,error}=await sb.storage.from(PRIVATE_BUCKET).download(path);if(error)throw error;
    if(/pdf/i.test(data.type||'')||/\.pdf$/i.test(path))throw new Error('PDF');
    const bmp=await createImageBitmap(data);const max=2000,sc=Math.min(1,max/Math.max(bmp.width,bmp.height));
    const c=document.createElement('canvas');c.width=Math.round(bmp.width*sc);c.height=Math.round(bmp.height*sc);c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
    return await new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error('변환 실패')),'image/png'))})();
  smsPngCache.set(path,pr);pr.catch(()=>smsPngCache.delete(path));return pr;
}
function smsPrefetch(){if(!smsOne||!window.ClipboardItem)return;smsPngOf(smsOne.path).catch(()=>{})}
async function smsPhotoDirect(id,btn){
  const e=smsEmp(id);if(!e)return;const ps=smsPhotosFor(e,smsKind),ph=smsPhone(e);
  if(!ps.length)return;
  if(!ph||!smsMobile()||!window.ClipboardItem||!navigator.clipboard?.write||ps.length!==1)return smsShare(id,btn);
  const body=smsText(e,null),ios=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  try{await navigator.clipboard.write([new ClipboardItem({'image/png':smsPngOf(ps[0].path)})])}
  catch(err){console.warn('v225 사진 복사 안 됨 → 공유 창',err);return smsShare(id,btn)}
  smsMark(e,'사진');smsDrawModal();if(typeof empDocRender==='function')empDocRender();
  const row=document.querySelector(`[data-smsphoto="${CSS.escape(id)}"]`)?.closest('.sms-row');
  if(row)row.insertAdjacentHTML('afterend','<p class="sms-paste-tip">📋 사진을 복사했어요. 문자 입력칸을 <b>꾹 눌러 「붙여넣기」</b>하면 사진이 붙어요. 그다음 전송.</p>');
  setTimeout(()=>{location.href=`sms:${ph}${ios?'&':'?'}body=${encodeURIComponent(body)}`},350);
}
if($('smsModal')){
  $('empDocTiles')?.addEventListener('click',ev=>{const b=ev.target.closest('[data-tile-sms]');if(b){ev.stopPropagation();smsOpenOne(b.dataset.tileSms)}});
  $('smsKinds').addEventListener('click',ev=>{const b=ev.target.closest('[data-smskind]');if(!b)return;smsKind=b.dataset.smskind;$('smsText').value=smsTpl(smsKind);smsDrawModal()});
  $('smsText').addEventListener('input',()=>{const t=smsLoad(SMS_TPL_KEY);t[smsKind]=$('smsText').value;smsSave(SMS_TPL_KEY,t)});
  $('smsReset').onclick=()=>{const t=smsLoad(SMS_TPL_KEY);delete t[smsKind];smsSave(SMS_TPL_KEY,t);$('smsText').value=SMS_DEFAULT[smsKind]};
  $('smsList').addEventListener('click',ev=>{const l=ev.target.closest('[data-smslink]');if(l){smsSendLink(l.dataset.smslink,l);return}const s=ev.target.closest('[data-smsphoto]');if(s)smsPhotoDirect(s.dataset.smsphoto,s)});
  const close=()=>{$('smsModal').classList.add('hidden');smsOne=null};
  $('smsClose').onclick=close;
  $('smsModal').addEventListener('click',ev=>{if(ev.target.id==='smsModal')close()});
}
// ----- v219: 가불 장부 아래 「대표님 확인 체크리스트」 — 직접 적으면 대표님 휴대폰 위젯(가불 보이기 링크)에 ☐, 대표님이 체크하면 ✓ 완료 -----
(()=>{
  let rows=null,err='',info={},busy=false;
  const hm=s=>{const d=new Date(s);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
  function draw(){
    const box=$('todoBox');if(!box)return;
    if(currentTab!=='가불'){show(box,false);return}show(box,true);
    const open=(rows||[]).filter(t=>!t.done_at),done=(rows||[]).filter(t=>t.done_at).sort((a,b)=>b.done_at.localeCompare(a.done_at));
    const row=t=>`<div class="todo-row${t.done_at?' done':''}"><label><input type="checkbox" data-todo="${t.id}"${t.done_at?' checked':''}><span class="todo-t">${esc(t.text)}</span></label><small>${esc(t.created_by||'')} ${esc(hm(t.created_at))}${t.done_at?` · <b class="ok">✓ ${esc(t.done_by||'')} ${esc(hm(t.done_at))} 완료</b>`:' · <b class="wait">확인 전</b>'}</small>${(info.boss||info.admin||t.created_by===info.me)?`<button type="button" class="ghost todo-del" data-todo-del="${t.id}" title="지우기">×</button>`:''}</div>`;
    box.innerHTML=`<div class="todo-hd"><b>✅ 대표님 확인 체크리스트</b><span class="todo-cnt${open.length?'':' zero'}">${open.length?'확인 전 '+open.length+'건':'모두 완료'}</span><button type="button" class="ghost" data-todo-re title="새로 불러오기">↻</button></div>
      <p class="py-help">여기에 적으면 대표님 휴대폰 위젯에 ☐로 떠요. 체크하면 누가 언제 했는지 남고 ✓ 완료로 바뀌어요.</p>
      <form class="todo-add" id="todoAdd"><input id="todoText" maxlength="200" placeholder="예: 홍길동 가불 30만 입금 확인 부탁드려요" autocomplete="off"><button type="submit" class="primary">추가</button></form>
      ${err?`<div class="adv-err">${esc(err)}</div>`:!rows?'<div class="adv-sub">불러오는 중…</div>':''}
      ${open.map(row).join('')}${done.length?`<div class="todo-sec">완료 (최근 30일)</div>`+done.map(row).join(''):''}`;
    $('todoAdd').onsubmit=async ev=>{ev.preventDefault();const i=$('todoText'),v=i.value.trim();if(!v)return;i.disabled=true;try{const t=await api('/api/todo/add',{text:v});(rows=rows||[]).push(t);i.value='';err=''}catch(e){alert(e.message||'추가하지 못했습니다.')}i.disabled=false;draw();$('todoText')?.focus()};
  }
  async function load(){if(busy)return;busy=true;try{const d=await api('/api/todo/list',{});rows=d.rows||[];info=d;err=''}catch(e){err=e.message||'불러오지 못했습니다.';rows=rows||[]}busy=false;draw()}
  const rg=renderGbView;renderGbView=function(){rg.apply(this,arguments);if(currentTab==='가불'){if(!rows)load();else draw()}else show($('todoBox'),false)};
  $('todoBox').addEventListener('click',async e=>{
    if(e.target.closest('[data-todo-re]')){load();return}
    const d=e.target.closest('[data-todo-del]');if(d){const t=(rows||[]).find(x=>String(x.id)===d.dataset.todoDel);if(!t||!confirm(`「${t.text}」 지울까요?`))return;try{await api('/api/todo/del',{id:t.id});rows=rows.filter(x=>x!==t)}catch(er){alert(er.message)}draw()}});
  $('todoBox').addEventListener('change',async e=>{const c=e.target.closest('[data-todo]');if(!c)return;const t=(rows||[]).find(x=>String(x.id)===c.dataset.todo);if(!t)return;c.disabled=true;
    try{const u=await api('/api/todo/check',{id:t.id,on:c.checked});Object.assign(t,u)}catch(er){alert(er.message||'저장하지 못했습니다.')}draw()});
})();
// ----- v226: 휴대폰 달력의 가불 일정 → 링크(?adv=번호) → ERP 열리면 바로 「확인 체크」 (사용자 12-17: 캘린더에서도 가불 체크) -----
(()=>{
  let id='';try{id=new URLSearchParams(location.search).get('adv')||''}catch(e){}
  if(!/^[A-Za-z0-9_-]{1,40}$/.test(id))return;
  try{const u=new URL(location.href);u.searchParams.delete('adv');history.replaceState(null,'',u.pathname+(u.search||'')+u.hash)}catch(e){}
  const won=n=>Number(n||0).toLocaleString('ko-KR')+'원',hm=s=>{const d=new Date(s);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
  let tries=0;
  const go=async()=>{
    if(!myAccount){if(++tries<120)setTimeout(go,500);return} // 로그인 기다림 (로그인 안 돼 있으면 로그인한 뒤에)
    let rows=[];try{rows=(await api('/api/advcheck/list',{})).rows||[]}catch(e){alert(e.message||'가불을 불러오지 못했습니다.');return}
    const r=rows.find(x=>x.id===id);
    if(!r){alert('이 가불을 찾지 못했어요. (지워졌거나, 지급일이 오늘보다 뒤인 가불은 그날 체크할 수 있어요)');return}
    const who=`💰 ${r.nm} ${won(r.a)} (${r.co} · ${+String(r.d).slice(5,7)}/${+String(r.d).slice(8,10)})`;
    const on=!r.checked_at;
    if(!confirm(on?`${who}\n\n이 가불을 「확인 완료」로 체크할까요?`:`${who}\n\n이미 ${r.checked_by||''} ${hm(r.checked_at)}에 확인했어요.\n체크를 취소할까요?`))return;
    try{await api('/api/advcheck/set',{id,on});alert(on?`✓ 확인 완료로 체크했어요 (${myAccount.name}).\n휴대폰 달력에는 다음 동기화 때 ✓로 바뀌어요.`:'체크를 취소했어요.')}catch(e){alert(e.message||'저장하지 못했습니다.')}
    try{if(currentTab==='대시보드')renderDashboard()}catch(e){}
  };
  setTimeout(go,300);
})();
// v226: 휴대폰 달력의 체크리스트 일정 → 링크(?todo=번호) → 바로 체크
(()=>{
  let id='';try{id=new URLSearchParams(location.search).get('todo')||''}catch(e){}
  if(!/^\d{1,12}$/.test(id))return;
  try{const u=new URL(location.href);u.searchParams.delete('todo');history.replaceState(null,'',u.pathname+(u.search||'')+u.hash)}catch(e){}
  const hm=s=>{const d=new Date(s);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`};
  let tries=0;
  const go=async()=>{
    if(!myAccount){if(++tries<120)setTimeout(go,500);return}
    let rows=[];try{rows=(await api('/api/todo/list',{})).rows||[]}catch(e){alert(e.message||'체크리스트를 불러오지 못했습니다.');return}
    const t=rows.find(x=>String(x.id)===id);
    if(!t){alert('이 체크리스트 항목을 찾지 못했어요. (지워졌을 수 있어요)');return}
    const on=!t.done_at;
    if(!confirm(on?`☐ ${t.text}\n\n완료로 체크할까요?`:`✓ ${t.text}\n\n이미 ${t.done_by||''} ${hm(t.done_at)}에 완료했어요.\n체크를 취소할까요?`))return;
    try{await api('/api/todo/check',{id:t.id,on});alert(on?`✓ 완료로 체크했어요 (${myAccount.name}).\n휴대폰 달력에는 다음 동기화 때 ✓로 바뀌어요.`:'체크를 취소했어요.')}catch(e){alert(e.message||'저장하지 못했습니다.')}
  };
  setTimeout(go,300);
})();
// ===== v232: 직원 목록 「📩 계약서 문자 여러 명」 — 체크한 사람에게 차례로(한 명씩 문자앱 열고, 전송 뒤 돌아오면 다음 사람). 무료 =====
var sbKind='계약',sbSel=new Set(),sbQueue=null; // sbQueue={items:[{id,name,ph,path,seq,label,url?}],i,mode,away}
function sbPool(){const q=($('sbSearch')?.value||'').trim();
  return filtered().filter(e=>!q||String(e.name||'').includes(q)).map(e=>{const p=sbKind==='계약'?smsContractPhoto(e):smsDormPhoto(e);return p?{e,p}:null}).filter(Boolean)}
function sbDrawPick(){
  document.querySelectorAll('[data-sbkind]').forEach(b=>b.classList.toggle('on',b.dataset.sbkind===sbKind));
  const pool=sbPool(),ids=new Set(pool.map(x=>x.e.id));[...sbSel].forEach(id=>{if(!ids.has(id))sbSel.delete(id)});
  const sent=smsLoad(SMS_SENT_KEY),all=pool.length&&pool.every(x=>sbSel.has(x.e.id));
  $('sbList').innerHTML=pool.length?`<label class="apf-all"><input type="checkbox" data-sb-all ${all?'checked':''}> 모두 고르기 (${pool.length}명)</label>`+pool.map(({e,p})=>{const ph=smsPhone(e),r=sent[e.id];return `<label${ph?'':' class="sb-nophone"'}><input type="checkbox" data-sb="${esc(e.id)}" ${sbSel.has(e.id)?'checked':''} ${ph?'':'disabled'}> ${esc(e.name||'')} <small>${esc(siteOf(e))}${e.department?' · '+esc(e.department):''} · ${ph?esc(fmtPhone(ph)):'번호 없음'}${p.seq?' · '+esc(p.seq)+'차':''}${r?' · <span class="sms-done">📩 '+esc(smsWhen(r.at))+'</span>':''}</small></label>`}).join(''):'<p class="bulk-help">계약서 사진이 있는 사람이 없습니다. (직원 목록에 보이는 사람 기준)</p>';
  $('sbGo').disabled=!sbSel.size;$('sbGo').textContent=sbSel.size?`${sbSel.size}명 차례로 보내기`:'차례로 보내기';
}
function sbOpen(){sbQueue=null;sbSel.clear();show($('sbPick'),true);show($('sbRun'),false);$('sbTitle').textContent='📩 계약서 문자 여러 명';$('sbMsg').textContent='';smsPhotoMap=null;smsLoadPhotos().then(()=>sbDrawPick());sbDrawPick();$('smsBulkModal').classList.remove('hidden')}
async function sbStart(){
  const pool=sbPool().filter(x=>sbSel.has(x.e.id)&&smsPhone(x.e));if(!pool.length)return;
  const photo=true; // v233: 링크 없앰, 사진만
  const items=pool.map(({e,p})=>({id:e.id,name:e.name,ph:smsPhone(e),path:p.path,seq:p.seq||null,label:sbKind==='계약'?'근로계약서':'기숙사 계약서',key:sbKind==='계약'?'계약':'dorm'}));
  $('sbGo').disabled=true;$('sbMsg').textContent=photo?'사진 준비하는 중…':'링크 만드는 중…';
  try{if(photo){for(const it of items)smsPngOf(it.path).catch(()=>{})}
    else{const {data,error}=await sb.storage.from(PRIVATE_BUCKET).createSignedUrls(items.map(x=>x.path),SMS_LINK_SEC);if(error)throw error;items.forEach((it,k)=>{it.url=data[k]?.signedUrl||''});const bad=items.filter(x=>!x.url);if(bad.length)throw new Error(bad.map(x=>x.name).join(', ')+' 링크 못 만듦')}}
  catch(err){$('sbMsg').textContent='';$('sbGo').disabled=false;alert('준비하지 못했습니다: '+(err.message||err));return}
  sbQueue={items,i:0,mode:photo?'사진':'링크',away:false,done:[]};show($('sbPick'),false);show($('sbRun'),true);sbDrawRun();
}
function sbBody(it){const e=smsEmp(it.id)||{name:it.name};const k=sbKind;let t=smsTpl(k).replace(/\{이름\}/g,it.name||'').replace(/\{회사\}/g,smsCoName(e));
  const ln=sbQueue.mode==='링크'?it.url:'';if(/\{사진링크\}/.test(t))t=t.replace(/\{사진링크\}/g,ln);else if(ln)t+='\n'+ln;return t.replace(/\n+$/,'')}
function sbDrawRun(){
  const q=sbQueue,n=q.items.length;$('sbTitle').textContent=`📩 차례로 보내기 ${Math.min(q.i+1,n)}/${n}`;
  if(q.i>=n){$('sbRun').innerHTML=`<div class="sb-done-box">✅ 다 보냈어요 (${q.done.length}명${n-q.done.length?` · 건너뜀 ${n-q.done.length}명`:''})</div><div class="modal-actions"><button type="button" class="primary" data-sbrun="close">닫기</button></div>`;return}
  const it=q.items[q.i],prev=q.done.length?q.items.find(x=>x.id===q.done[q.done.length-1]):null;
  $('sbRun').innerHTML=`${prev?`<p class="sb-prev">✓ ${esc(prev.name)} 보냄</p>`:''}<div class="sb-cur"><b>${esc(it.name)}</b> <small>${esc(fmtPhone(it.ph))} · ${esc(it.label)}${it.seq?' '+esc(it.seq)+'차':''}</small></div>
    <button type="button" class="primary sb-send" data-sbrun="send">📩 ${esc(it.name)}에게 ${q.mode==='사진'?'사진으로 ':''}보내기</button>
    ${q.mode==='사진'?'<p class="sms-paste-tip">문자창이 열리면 입력칸을 <b>꾹 눌러 「붙여넣기」</b> → 전송 → 이 화면으로 돌아오세요.</p>':'<p class="sms-help">문자앱에서 전송한 뒤 이 화면으로 돌아오면 다음 사람이 나옵니다.</p>'}
    <div class="sb-queue">${q.items.map((x,k)=>`<span class="${k<q.i?(q.done.includes(x.id)?'ok':'skip'):k===q.i?'cur':''}">${esc(x.name)}</span>`).join('')}</div>
    <div class="modal-actions"><button type="button" class="ghost" data-sbrun="skip">건너뛰기</button><button type="button" class="ghost" data-sbrun="stop">그만하기</button></div>`;
}
async function sbSendCur(){
  const q=sbQueue,it=q.items[q.i];if(!it)return;const body=sbBody(it),ios=/iPhone|iPad|iPod/i.test(navigator.userAgent);
  if(q.mode==='사진'){try{await navigator.clipboard.write([new ClipboardItem({'image/png':smsPngOf(it.path)})])}catch(err){alert('사진을 복사하지 못했습니다. 이 휴대폰에서는 직원 상세 「서류·사진」 탭의 「📩 문자」로 한 명씩 보내 주세요.');return}}
  const e=smsEmp(it.id);if(e){const s=smsLoad(SMS_SENT_KEY),at=new Date().toISOString(),keys=(s[e.id]&&s[e.id].keys)||{};s[e.id]={kind:sbKind,how:q.mode,at,keys};smsSave(SMS_SENT_KEY,s)}
  q.done.push(it.id);q.i++;q.away=true;
  if(smsMobile())setTimeout(()=>{location.href=`sms:${it.ph}${ios?'&':'?'}body=${encodeURIComponent(body)}`},q.mode==='사진'?300:0);
  else{try{const b=await smsPngOf(it.path),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=`${it.name} ${it.label}.png`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000)}catch(x){}await smsCopyText(body);alert(`${it.name}님 계약서 사진을 내려받고 문구를 복사했습니다. ${fmtPhone(it.ph)} 로 보내세요.`)}
  sbDrawRun();
}
if($('smsBulkModal')){
  $('smsBulkBtn').onclick=sbOpen;
  const close=()=>{$('smsBulkModal').classList.add('hidden');sbQueue=null};
  $('sbClose').onclick=close;$('sbCancel').onclick=close;
  $('sbKinds').addEventListener('click',ev=>{const b=ev.target.closest('[data-sbkind]');if(!b)return;sbKind=b.dataset.sbkind;sbSel.clear();sbDrawPick()});
  $('sbSearch').addEventListener('input',sbDrawPick);
  $('sbList').addEventListener('change',ev=>{const a=ev.target.closest('[data-sb-all]');if(a){sbPool().forEach(x=>{if(!smsPhone(x.e))return;a.checked?sbSel.add(x.e.id):sbSel.delete(x.e.id)});sbDrawPick();return}const c=ev.target.closest('[data-sb]');if(!c)return;c.checked?sbSel.add(c.dataset.sb):sbSel.delete(c.dataset.sb);sbDrawPick()});
  $('sbGo').onclick=sbStart;
  $('sbRun').addEventListener('click',ev=>{const b=ev.target.closest('[data-sbrun]');if(!b)return;const a=b.dataset.sbrun;
    if(a==='send')sbSendCur();else if(a==='skip'){sbQueue.i++;sbDrawRun()}else if(a==='stop'){sbQueue.i=sbQueue.items.length;sbDrawRun()}else if(a==='close')close()});
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&sbQueue&&sbQueue.away){sbQueue.away=false;sbDrawRun()}});
}
// ----- v241: 「#가불요청#」 글 붙여넣기 → 가불 장부 자동 기입 (사용자 12-18) -----
// 글 모양: 첫 줄 #가불요청#, 날짜 줄(12.16 / 12월16일 / (오늘입금)), 그 뒤 한 줄에 한 사람: [업체] 이름 금액 은행/계좌
// 업체가 없으면 직원 목록에서 이름으로 찾고, 계좌가 없으면 전에 가불 받은 계좌. 공제월 = 지급일의 달. 같은 사람·날짜·금액이 이미 있으면 빼 둠.
const GR_CO=[[/^삼우\s*1\s*공장$|^삼우\s*1$|^1\s*공장$/,'삼우1공장'],[/^삼우\s*2\s*공장$|^삼우\s*2$|^2\s*공장$/,'삼우2공장'],[/^세원$/,'세원'],[/^대한전선$|^대한$/,'대한전선'],[/^충주$/,'충주'],[/^석문$|^삼일$/,'석문']];
const GR_BANK='하나|국민|신한|우리|농협|기업|IBK|ibk|카카오|카뱅|토스|케이|케뱅|새마을|우체국|수협|SC|sc|제일|씨티|부산|대구|경남|광주|전북|제주|신협|산림|산업|저축';
let grState={txt:'',rows:[]};
function grCo(tok){const t=String(tok||'').trim();for(const [re,co] of GR_CO)if(re.test(t))return co;return ''}
function grAmt(s){let m=s.match(/(\d+(?:\.\d+)?)\s*만\s*(?:(\d+)\s*천)?\s*원?/);if(m)return{a:Math.round(+m[1]*10000+(+m[2]||0)*1000),hit:m[0]};
  m=s.match(/(\d+)\s*천\s*원?/);if(m)return{a:+m[1]*1000,hit:m[0]};
  m=s.match(/(?:^|\s)(\d{1,3}(?:,\d{3})+|\d{4,7})\s*원?(?=\s|$)/);if(m)return{a:+m[1].replace(/,/g,''),hit:m[0]};return null}
function grDate(s,base){const now=today(),Y=now.getFullYear();let m=s.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);let y,mo,d;
  if(m){y=+m[1];mo=+m[2];d=+m[3]}else{m=s.match(/(?:^|[^\d])(\d{1,2})\s*[.\/월]\s*(\d{1,2})\s*일?(?!\d)/);if(m){mo=+m[1];d=+m[2];y=Y;if(mo>now.getMonth()+2)y=Y-1}}
  if(mo&&d&&mo<=12&&d<=31)return `${y}-${String(mo).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  if(/오늘/.test(s))return localDateKey(now);if(/어제/.test(s)){const x=new Date(now);x.setDate(x.getDate()-1);return localDateKey(x)}return base}
function grParse(txt){const out=[];let day=localDateKey(today());
  String(txt||'').split(/\r?\n/).forEach(raw=>{let s=raw.replace(/#[^#\n]*#/g,' ').replace(/\s+/g,' ').trim();if(!s)return;
    /* 계좌: 「은행/번호」 「은행 번호」 「은행은행 번호」 (뒤에 괄호 = 계좌 메모) */
    let bank='',acct='',acm='';const bm=s.match(new RegExp(`(\\S*?(?:${GR_BANK})\\S*?)\\s*[/:：]?\\s*(\\d[\\d\\- ]{5,}\\d)(?:\\s*\\(([^)]*)\\))?`))||s.match(/(\S+?)\s*\/\s*(\d[\d\- ]{5,}\d)(?:\s*\(([^)]*)\))?/);
    if(bm){bank=bm[1].replace(/[/:：]$/,'');acct=bm[2].replace(/\s+/g,'');acm=(bm[3]||'').trim();s=s.replace(bm[0],' ')}
    const am=grAmt(s);
    if(!am){day=grDate(s,day);return}
    s=s.replace(am.hit,' ');let co='';const left=[];
    s.split(/[\s,·]+/).forEach(tk=>{if(!tk)return;const c=grCo(tk);if(c&&!co){co=c;return}left.push(tk)});
    if(!co){const j=s.replace(/\s+/g,'');for(const k of ['삼우1공장','삼우2공장','대한전선'])if(j.startsWith(k)){co=k;break}}
    let nm=left.join(' ').replace(/^(삼우[12]공장|대한전선)/,'').replace(/\(.*?\)/g,' ').replace(/(가불|요청|입금|님|씨)$/g,'').replace(/[-–:：.]+$/,'').trim();
    nm=nm.split(' ').filter(x=>x&&!/^(가불|요청|입금|부탁|드립니다|드려요|원)$/.test(x)).join(' ');
    out.push({nm,co,d:day,a:am.a,bank,acct,acm,src:raw.trim()})});
  return out}
function grCheck(rows){return rows.map(r=>{const o={...r,warn:[]};
  if(!o.co){const e=o.nm&&gbEmpOf(o.nm,o.d.slice(0,7),GB_ADV_CO);if(e&&GB_ADV_CO.includes(siteOf(e))){o.co=siteOf(e);o.coAuto=1}}
  if(o.nm&&!o.acct){const a=gbAcctOf(o.nm);if(a){o.bank=a.bank||'';o.acct=a.acct;o.acm=a.acm||'';o.acAuto=a.from}}
  o.ym=o.d.slice(0,7);if(!o.nm)o.warn.push('이름 없음');if(!o.co)o.warn.push('업체를 골라 주세요');
  if(o.co&&o.nm&&!gbEmpOf(o.nm,o.ym,[o.co]))o.warn.push('직원 목록에 없는 이름');
  if(o.co&&gbData(o.co,o.ym).adv.some(x=>swNorm(x.nm)===swNorm(o.nm)&&+x.a===+o.a&&(x.d||'')===o.d)){o.dup=1;o.warn.push('이미 넣은 가불')}
  o.on=!o.dup&&!!o.co&&!!o.nm;return o})}
function grDraw(){const box=$('grOut');if(!box)return;const R=grState.rows;
  if(!grState.txt.trim()){box.innerHTML='';return}
  if(!R.length){box.innerHTML='<p class="gr-none">금액(예: 50만원)이 있는 줄을 못 찾았어요. 한 줄에 「업체 이름 금액 은행/계좌」로 써 주세요.</p>';return}
  const cos=gbCos(),n=R.filter(r=>r.on).length,sum=R.filter(r=>r.on).reduce((t,r)=>t+r.a,0);
  const coSel=(r,i)=>`<select class="gr-co" data-i="${i}"><option value="">업체</option>${cos.map(c=>`<option value="${esc(c)}"${c===r.co?' selected':''}>${esc(GB_SHORT[c]||c)}</option>`).join('')}</select>`;
  box.innerHTML=`<div class="sws-scroll"><table class="sws-ded gr-t"><thead><tr><th></th><th>성명</th><th>업체</th><th>지급일</th><th>가불금</th><th>은행</th><th>계좌번호</th><th>공제월</th><th>확인</th></tr></thead><tbody>
    ${R.map((r,i)=>`<tr class="${r.on?'':'off'}${r.warn.length?' warn':''}"><td><input type="checkbox" class="gr-on" data-i="${i}"${r.on?' checked':''}${r.co&&r.nm?'':' disabled'}></td><td class="l">${esc(r.nm||'?')}</td><td class="${r.coAuto?'auto':''}">${coSel(r,i)}</td><td>${esc(r.d.slice(5).replace('-','.'))}</td><td class="r red">${slN(r.a)}</td><td class="${r.acAuto?'auto':''}">${esc(r.bank)}</td><td class="${r.acAuto?'auto':''}">${esc(r.acct)}${r.acm?` <small>(${esc(r.acm)})</small>`:''}</td><td>${+r.ym.slice(5)}월 급여</td><td class="gr-w">${r.warn.length?esc(r.warn.join(' · ')):'✓'}</td></tr>`).join('')}</tbody></table></div>
    <div class="gr-foot"><span>${n}건 · ${slN(sum)}원</span><button type="button" class="primary" id="grAdd"${n?'':' disabled'}>${n}건 가불 장부에 넣기</button><button type="button" class="ghost sm" id="grClear">지우기</button></div>
    <p class="sws-note">초록 칸 = 글에 없어서 자동으로 채운 것(업체는 직원 목록, 계좌는 전에 가불 받은 계좌). 넣은 뒤에도 아래 장부에서 고칠 수 있어요.</p>`}
function grRead(){grState.txt=$('grTxt')?.value||'';grState.rows=grCheck(grParse(grState.txt));grDraw()}
async function grAdd(){const R=grState.rows.filter(r=>r.on&&r.co&&r.nm);if(!R.length)return;const b=$('grAdd');if(b)b.disabled=true;
  for(const r of R){await gbLoad(r.co,r.ym);gbSave(r.co,r.ym,D=>D.adv.push({id:gbId(),nm:r.nm,d:r.d,a:r.a,bank:r.bank,acct:r.acct,acm:r.acm,m:'',ded:false}))}
  const yms=[...new Set(R.map(r=>r.ym))];if(yms.length===1&&yms[0]!==gbYm)gbYm=yms[0];
  grState={txt:'',rows:[]};renderGbView();gbMsg(`가불요청 ${R.length}건을 넣었습니다 (${yms.map(y=>+y.slice(5)+'월 급여').join(', ')}).`)}
{const ga=gbAdvHtml;gbAdvHtml=function(cos){return`<div class="sws-card gr-box"><div class="gr-hd"><b>📋 가불요청 글 붙여넣기</b><span>단톡방 「#가불요청#」 글을 그대로 붙여넣으면 아래 표로 읽어요. 확인하고 「넣기」를 누르면 장부에 들어갑니다.</span></div>
  <textarea id="grTxt" rows="4" placeholder="#가불요청#&#10;12.16(오늘입금)&#10;삼우2공장 홍길동 50만원 하나/000-0000-0000">${esc(grState.txt)}</textarea><div id="grOut"></div></div>`+ga(cos)};
  const rg=renderGbView;renderGbView=function(){rg.apply(this,arguments);if(currentTab==='가불'&&$('grOut'))grDraw()};
  $('gbView').addEventListener('input',e=>{if(e.target.id==='grTxt')grRead()});
  $('gbView').addEventListener('change',e=>{const t=e.target,i=+t.dataset.i;if(t.classList.contains('gr-on')){grState.rows[i].on=t.checked;grDraw();return}
    if(t.classList.contains('gr-co')){const r=grState.rows[i];r.co=t.value;r.coAuto=0;const k=grCheck([{...r,co:t.value,warn:[]}])[0];Object.assign(r,k,{coAuto:0});grDraw()}});
  $('gbView').addEventListener('click',e=>{const t=e.target.closest('button');if(!t)return;if(t.id==='grAdd'){grAdd();return}if(t.id==='grClear'){grState={txt:'',rows:[]};const a=$('grTxt');if(a)a.value='';grDraw()}});}

/* v244: 프로그램 없이 백업 폴더 지정 (크롬·엣지 「폴더 저장」 기능). 폴더 연결은 이 브라우저(IndexedDB)에 기억.
   ERP가 열려 있으면 하루 한 번(한국 10:40 뒤) 그 폴더에 ERP백업_최신.xlsx·.json + 사진·서류\ 바뀐 파일만 덮어씀. ERP에서 지운 파일은 안 지움 */
const BKD_DB='erp-bk-dir',BKD_LS='erp-bk-dir-last',BKD_BN={'sewon-employee-photos':'직원사진','erp-private-docs':'계약서·신분증','erp-doc-forms':'서류양식'};
let bkdBusy=false,bkdMsgTxt='';
const bkdOk=()=>typeof window.showDirectoryPicker==='function';
function bkdIdb(mode,fn){return new Promise((res,rej)=>{let q;try{q=indexedDB.open(BKD_DB,1)}catch(e){return rej(e)}q.onupgradeneeded=()=>q.result.createObjectStore('h');q.onerror=()=>rej(q.error);q.onsuccess=()=>{const db=q.result,t=db.transaction('h',mode),st=t.objectStore('h'),r=fn(st);t.oncomplete=()=>{db.close();res(r&&r.result)};t.onerror=()=>{db.close();rej(t.error)}}})}
const bkdGet=()=>bkdIdb('readonly',st=>st.get('dir')).catch(()=>null);
const bkdPut=h=>bkdIdb('readwrite',st=>st.put(h,'dir'));
const bkdDel=()=>bkdIdb('readwrite',st=>st.delete('dir'));
function bkdLast(){try{return JSON.parse(localStorage.getItem(BKD_LS)||'null')}catch(e){return null}}
function bkdKstDay(t){return new Date((t||Date.now())+9*3600e3).toISOString().slice(0,10)}
function bkdDue(){/* 오늘 한국 10:40이 지났고, 그 뒤로 아직 PC에 저장 안 했으면 */const l=bkdLast(),now=Date.now(),t=Date.parse(bkdKstDay(now)+'T10:40:00+09:00');return now>=t&&(!l||!(Date.parse(l.at)>=t))}
async function bkdWrite(dir,path,data){let d=dir;const parts=path.split('/');for(const p of parts.slice(0,-1))d=await d.getDirectoryHandle(p,{create:true});const fh=await d.getFileHandle(parts.at(-1),{create:true});const w=await fh.createWritable();await w.write(data);await w.close()}
async function bkdRead(dir,path){try{let d=dir;const parts=path.split('/');for(const p of parts.slice(0,-1))d=await d.getDirectoryHandle(p);const f=await(await d.getFileHandle(parts.at(-1))).getFile();return f}catch(e){return null}}
async function bkdFile(key){const h={'content-type':'application/json'};const {data:{session}}=await sb.auth.getSession();if(session)h.authorization='Bearer '+session.access_token;const r=await fetch('/api/backup/file',{method:'POST',headers:h,body:JSON.stringify({file:key}),cache:'no-store'});if(!r.ok){let m='';try{m=(await r.json()).message}catch(e){}throw new Error(m||('서버 응답 오류 ('+r.status+')'))}return r.blob()}
function bkdMsg(t){bkdMsgTxt=t;const el=$('bkDirInfo');if(el)el.innerHTML=t}
// v246: 사진·서류 폴더를 직원 id 대신 「회사_이름」으로 (같은 회사·이름이 둘이면 뒤에 id 앞 4자리)
function bkdEmpDirs(tabs){const emp=(tabs.find(t=>t.tbl==='sewon_employees')||{rows:[]}).rows,cnt={},m={};
  const nm=d=>(String(d.site||'').trim()||'회사없음')+'_'+(String(d.name||'').trim()||'이름없음');
  for(const r of emp){const d=r.data||{};if(d.id)cnt[nm(d)]=(cnt[nm(d)]||0)+1}
  for(const r of emp){const d=r.data||{};if(!d.id)continue;let v=nm(d);if(cnt[v]>1)v+='_'+String(d.id).slice(0,4);m[String(d.id)]=v.replace(/[<>:"\\/|?*]/g,'_').replace(/[. ]+$/,'')}
  return m}
// v246: 직원 목록 「엑셀 내보내기」와 같은 엑셀을 회사마다 (재직 먼저 입사일순, 그다음 퇴사) → 직원목록\회사_직원목록.xlsx
async function bkdEmpXlsx(dir,say){if(!employees.length)return;
  if(!calendarEvents.length&&!calendarLoadError){try{await loadCalendarEvents(true)}catch(e){}}
  const g={};for(const e of employees){const k=siteOf(e);(g[k]=g[k]||[]).push(e)}
  for(const [co,l] of Object.entries(g)){l.sort((a,b)=>(isTerminated(a)-isTerminated(b))||String(a.hire_date||'').localeCompare(String(b.hire_date||''))||String(a.name||'').localeCompare(String(b.name||''),'ko'));
    const buf=await buildEmployeeExcel(l,co+' 직원 목록',(i,n)=>{if(i%10===0||i===n)say(`직원 목록 엑셀 ${co} ${i}/${n}`)});
    await bkdWrite(dir,'직원목록/'+String(co).replace(/[<>:"\\/|?*]/g,'_')+'_직원목록.xlsx',new Blob([buf]))}}
/* v257: 사진·서류 파일 이름을 사람이 알아보게 — 「직원 사진·서류\회사_이름\이름_근로계약서 2차_2026-12-01.jpg」, 서류 양식은 「서류 양식\회사_폴더\원래 파일 이름」
   무슨 파일인지는 직원정보(사진·신분증·통장사본·기숙사 계약서)·근로계약(차수) 칸에 적힌 경로로 알아냄. 지금 안 쓰는 옛 파일은 「(예전)」 */
function bkdNamer(tabs){const T=n=>(tabs.find(t=>t.tbl===n)||{rows:[]}).rows.map(r=>r.data||{}),ed=bkdEmpDirs(tabs),ref={},used={};
  const safe=x=>String(x||'').replace(/[<>:"\\/|?*\u0000-\u001f]/g,'_').replace(/[. ]+$/,'').trim()||'이름없음';
  const put=(b,p,id,lab)=>{if(p&&id&&!ref[b+'/'+p])ref[b+'/'+p]={id:String(id),lab}};
  for(const e of T('sewon_employees')){put(PHOTO_BUCKET,photoPathFromUrl(e.photo_url),e.id,'사진');put(PHOTO_BUCKET,photoPathFromUrl(e.id_document_url),e.id,'신분증');put(PRIVATE_BUCKET,e.id_doc_path,e.id,'신분증');put(PRIVATE_BUCKET,e.bank_doc_path,e.id,'통장사본');put(PRIVATE_BUCKET,e.dorm_doc_path,e.id,'기숙사 계약서')}
  for(const c of T('sewon_contract_history'))put(PRIVATE_BUCKET,c.doc_path,c.employee_id,c.sequence_no?`근로계약서 ${c.sequence_no}차`:'근로계약서');
  const fo={},forms={};for(const x of T('erp_doc_folders'))fo[x.id]=[x.company,x.name].filter(Boolean).join('_').normalize('NFC');for(const x of T('erp_doc_forms'))if(x.file_path)forms[x.file_path]=x;
  const uniq=p=>{const m=p.match(/^(.*?)(\.[^./]*)?$/);let q=p,k=2;while(used[q])q=`${m[1]} (${k++})${m[2]||''}`;used[q]=1;return q};
  return(b,n)=>{const segs=n.split('/'),base=segs[segs.length-1],ext=(base.match(/\.[A-Za-z0-9]{1,5}$/)||[''])[0].toLowerCase(),tm=n.match(/(?:^|[-_/])(1[5-9]\d{11})(?=[-_.])/),day=tm?ymdLocal(new Date(+tm[1])):'';
    if(b===FORMS_BUCKET){const x=forms[n];if(!x)return uniq(`서류 양식/목록에 없는 파일/서류양식${day?'_'+day:''}${ext}`);
      let fn=String(x.file_name||'').normalize('NFC').trim()||'이름없는 양식';if(ext&&!/\.[A-Za-z0-9]{1,6}$/.test(fn))fn+=ext;if(x.hidden_at)fn=fn.replace(/(\.[A-Za-z0-9]{1,6})?$/,' (지운 양식)$1');
      return uniq(`서류 양식/${safe(fo[x.folder_id]||'폴더 없음')}/${safe(fn)}`)}
    const r=ref[b+'/'+n],id=r?r.id:segs.find(x=>ed[x]),who=id&&ed[id]?ed[id]:'직원 못 찾음',nm=who.includes('_')?who.slice(who.indexOf('_')+1):who;
    const lab=r?r.lab:(/^contract-(\d+)/.test(base)?`근로계약서 ${RegExp.$1}차`:/^id-/.test(base)||segs[0]==='id-documents'?'신분증':/^bank-/.test(base)?'통장사본':/^dorm-/.test(base)?'기숙사 계약서':b===PHOTO_BUCKET?'사진':'서류')+' (예전)';
    if(!(id&&ed[id]))return uniq(`직원 사진·서류/직원 못 찾음/${safe(segs.join('_'))}`);
    return uniq(`직원 사진·서류/${safe(who)}/${safe(nm)}_${lab}${day?'_'+day:''}${ext}`)}}
/* v257: 가불대장 = 원본 파일처럼 해마다 한 파일 「가불대장\가불대장 26년.xlsx」 (시트 「가불」, 공제월 순) */
async function bkdGbFiles(dir,tabs,say){const pay=tabs.find(t=>t.tbl==='erp_pay_months'),g=bkGbRows(pay&&pay.rows),by={};
  g.adv.filter(x=>!x._st&&x.ym).forEach(x=>{(by[x.ym.slice(0,4)]=by[x.ym.slice(0,4)]||[]).push({...x,ded:!!x.ded})});
  for(const[y,L]of Object.entries(by)){say(`가불대장 ${y.slice(2)}년 저장 중…`);L.sort((a,b)=>a.ym.localeCompare(b.ym)||String(a.d||'').localeCompare(String(b.d||'')));
    const wb=new ExcelJS.Workbook();wb.creator='가나안ERP';gbAdvSheet(wb,L);await bkdWrite(dir,`가불대장/가불대장 ${y.slice(2)}년.xlsx`,new Blob([await wb.xlsx.writeBuffer()]))}}
async function bkdSave(dir,why){if(bkdBusy)return;bkdBusy=true;const say=t=>bkdMsg(`<b>PC 저장 중</b> ${esc(t)}`);
  try{const {buf,st,tabs}=await bkBuild(t=>say(t?'받는 중… '+bkName(t):'엑셀 만드는 중…'));
    say('엑셀 저장 중…');await bkdWrite(dir,'ERP백업_최신.xlsx',new Blob([buf]));
    const raw={backup_at:((st.runs||[])[0]||{}).finished_at||'',saved_at:new Date().toISOString(),tables:Object.fromEntries(tabs.map(t=>[t.tbl,t.rows]))};
    await bkdWrite(dir,'ERP백업_최신.json',new Blob([JSON.stringify(raw)],{type:'application/json'}));
    await bkdEmpXlsx(dir,say);
    await bkdGbFiles(dir,tabs,say);
    const IDX='직원 사진·서류/_받은목록.json';let idx={};const f=await bkdRead(dir,IDX);if(f){try{idx=JSON.parse(await f.text())||{}}catch(e){}}
    const files=(tabs.find(t=>t.tbl==='파일목록')||{rows:[]}).rows.filter(r=>!r.deleted_at).map(r=>r.data||{}).filter(d=>{const n=String(d['파일']||'');return d['보관함']&&n&&!n.endsWith('/')&&!/\.emptyFolderPlaceholder$/.test(n)}).sort((a,b)=>(a['보관함']+'/'+a['파일']).localeCompare(b['보관함']+'/'+b['파일']));
    const namer=bkdNamer(tabs);let nNew=0,nSame=0,nBad=0,i=0;
    for(const d of files){i++;const b=String(d['보관함']),n=String(d['파일']),key=b+'/'+n,stamp=String(d.updated_at||'')+'|'+String(d['크기']||''),path=namer(b,n);
      if(idx[key]===stamp+'|'+path&&await bkdRead(dir,path)){nSame++;continue}
      if(i%5===0||nNew<3)say(`사진·서류 ${i}/${files.length}`);
      try{await bkdWrite(dir,path,await bkdFile(key));idx[key]=stamp+'|'+path;nNew++}catch(e){nBad++;console.warn('백업 파일 못 받음',key,e)}}
    await bkdWrite(dir,IDX,new Blob([JSON.stringify(idx)],{type:'application/json'}));
    const rows=tabs.reduce((t,x)=>t+x.rows.length,0),last={at:new Date().toISOString(),why,tables:tabs.length,rows,nNew,nSame,nBad,folder:dir.name};
    try{localStorage.setItem(BKD_LS,JSON.stringify(last))}catch(e){}
    bkdShow();return last}
  catch(e){bkdMsg(`<span class="bk-bad">PC 저장 실패: ${esc(e.message||String(e))}</span>`);throw e}finally{bkdBusy=false}}
async function bkdShow(){const el=$('bkDirInfo');if(!el)return;if(!bkdOk()){el.innerHTML='이 브라우저는 폴더 저장이 안 돼요. PC의 크롬이나 엣지에서 열어 주세요.';show($('bkDirSave'),false);return}
  const h=await bkdGet(),l=bkdLast();show($('bkDirSave'),!!h);$('bkDirPick').textContent=h?'백업 폴더 바꾸기':'백업 폴더 지정';
  if(!h){el.innerHTML='아직 폴더를 지정하지 않았어요. 「백업 폴더 지정」을 눌러 이 컴퓨터의 폴더를 고르세요.';return}
  let perm='granted';try{perm=await h.queryPermission({mode:'readwrite'})}catch(e){}
  el.innerHTML=`<b>PC 백업 폴더</b> 📁 ${esc(h.name)}${perm!=='granted'?' <em class="bk-bad">· 저장 허락 필요 (「지금 PC에 저장」을 눌러 「허용」)</em>':''}<br>`+(l?`<b>마지막 PC 저장</b> ${esc(bkF(l.at))} · 표 ${l.tables}개 ${Number(l.rows).toLocaleString()}줄 · 사진·서류 새로·바뀐 ${l.nNew}개${l.nBad?` · <span class="bk-bad">못 받음 ${l.nBad}개</span>`:''}`:'아직 PC에 저장한 적 없음')+'<br><small>이 컴퓨터에서 ERP가 열려 있으면 매일 10시 40분 뒤, ERP를 3분 동안 안 쓸 때 이 폴더에 덮어써요.</small>'}
async function bkdPick(){if(!bkdOk())return alert('이 브라우저는 폴더 저장이 안 돼요. PC의 크롬이나 엣지에서 열어 주세요.');
  let h;try{h=await window.showDirectoryPicker({id:'erp-backup',mode:'readwrite',startIn:'desktop'})}catch(e){if(e&&e.name==='AbortError')return;return alert('폴더를 못 골랐어요: '+e.message)}
  try{await bkdPut(h)}catch(e){return alert('폴더를 기억하지 못했어요: '+e.message)}
  await bkdShow();if(confirm(`「${h.name}」 폴더에 지금 바로 백업을 저장할까요?`))bkdSaveNow()}
async function bkdSaveNow(){const h=await bkdGet();if(!h)return bkdPick();const b=$('bkDirSave'),o=b.textContent;b.disabled=true;
  try{let p=await h.queryPermission({mode:'readwrite'});if(p!=='granted')p=await h.requestPermission({mode:'readwrite'});if(p!=='granted')throw new Error('폴더 저장을 허락하지 않았어요');
    const l=await bkdSave(h,'손으로');alert(`PC 백업 폴더 「${h.name}」에 저장했어요.\n표 ${l.tables}개 · 사진·서류 새로·바뀐 ${l.nNew}개${l.nBad?` · 못 받음 ${l.nBad}개`:''}`)}
  catch(e){if(!/저장 실패/.test(bkdMsgTxt))alert('PC 저장 실패: '+e.message)}finally{b.disabled=false;b.textContent=o}}
/* v274: 자동 PC 백업은 사진까지 든 큰 엑셀(12-30 기준 288MB)을 만드느라 화면이 멈춤 → ERP에서 3분 동안 아무것도 안 할 때만 시작 */
let bkdActAt=Date.now();['pointerdown','pointermove','keydown','wheel','touchstart'].forEach(t=>document.addEventListener(t,()=>{bkdActAt=Date.now()},{capture:true,passive:true}));
const bkdIdle=()=>Date.now()-bkdActAt>=3*60*1000;
async function bkdAuto(){try{if(!bkdOk()||bkdBusy||myAccount?.role!=='관리자'||!bkdDue())return;const h=await bkdGet();if(!h)return;
  if((await h.queryPermission({mode:'readwrite'}))!=='granted'){bkdNag(h);return}
  if(!bkdIdle())return;await bkdSave(h,'자동')}catch(e){console.warn('PC 자동 백업 실패',e)}}
function bkdNag(h){if($('bkdNag'))return;const d=document.createElement('div');d.id='bkdNag';d.className='bkd-nag';
  d.innerHTML=`<span>오늘 PC 백업을 아직 못 했어요 (폴더 「${esc(h.name)}」 저장 허락 필요)</span><button type="button" class="primary sm">지금 저장</button><button type="button" class="ghost sm" aria-label="닫기">✕</button>`;
  d.querySelector('.primary').onclick=async()=>{d.remove();try{let p=await h.requestPermission({mode:'readwrite'});if(p==='granted'&&confirm('지금 저장할까요? 사진까지 저장하느라 화면이 잠시 멈출 수 있어요.\n\n「취소」를 누르면 ERP를 3분 동안 안 쓸 때 저절로 저장합니다.'))await bkdSave(h,'자동')}catch(e){alert('PC 저장 실패: '+e.message)}};
  d.querySelector('.ghost').onclick=()=>d.remove();document.body.appendChild(d)}
if($('bkDirPick')){$('bkDirPick').onclick=bkdPick;$('bkDirSave').onclick=bkdSaveNow}
setTimeout(bkdAuto,15000);setInterval(bkdAuto,60*1000);
/* ===================== v249: 급여 · 석문(=삼일) =====================
   ① 업체가 준 「외국인근로자 근무내역.xlsx」 또는 「석문 도급비.xls」 + 가치업 → 다른 칸만 노란색. 받은 파일은 글자·수식·칸 크기 그대로 두고 칸 색 번호만 바꿔 돌려줌
   ② 급여명세서: 원래 「석문 (주) N월 급여명세서.xlsx」 명세표 칸·수식 그대로 (25.12~26.11 파일로 확인)
   저장 = erp_pay_months site '석문' (DB 변경 없음). 다른 회사 급여 화면은 건드리지 않음 */
const SM_CO='석문',SM_WAGE=10320,SM_CASH=220000,SM_F=['잔업','특근','특잔','야간'];
const SM_HOL=new Set([...PY_HOL,...SW_HOL_EXTRA,'2025-12-25']);
let sm={ym:'',M:null,buf:null,fname:'',g:null,gname:'',p:null,prevLv:{},saved:null,busy:false},smTab='cmp',smWho='',smTimer=null,smGcuVer=-1;
const smNewP=()=>({pick:{},pair:{},s:{},grace:2,pay:'',cash:false});
const smIsTab=()=>currentTab==='석문급여';
const smP2=n=>String(n).padStart(2,'0'),smYmd=(ym,d)=>`${ym}-${smP2(d)}`,smLast=ym=>new Date(+ym.slice(0,4),+ym.slice(5),0).getDate(),smWd=ymd=>new Date(ymd+'T00:00:00').getDay();
const smAdd=(ymd,n)=>{const d=new Date(ymd+'T00:00:00');d.setDate(d.getDate()+n);return swYmd(d)};
const smHm=m=>m==null?'':`${smP2(Math.floor(m/60)%24)}:${smP2(m%60)}`;
function smMsg(t,bad){const m=$('smMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
/* ---------- 파일 읽기 ---------- */
async function smBook(u8){await pyLib();try{return XLSX.read(u8,{type:'array'})}catch(e){if(!/ExternSheet/i.test(e.message||''))throw e;return XLSX.read(pyFixXls(u8),{type:'array',cellFormula:false})}}
const smV=(ws,r,c)=>{const x=ws[XLSX.utils.encode_cell({r,c})];return x==null||x.v==null?'':x.v};
const smN=v=>typeof v==='number'?v:0,smName=v=>String(v||'').replace(/\s*사원\s*$/,'').replace(/\s+/g,'').trim();
// 달: 파일 이름에 해가 있으면 그대로, 없으면 (근무내역) 1일 요일이 맞는 가장 가까운 해
function smYm(fname,title,wd1){let m=fname.match(/(20\d\d)\s*년\s*(\d{1,2})\s*월/);if(m)return`${m[1]}-${smP2(+m[2])}`;m=String(title||'').match(/(\d{1,2})\s*월/)||fname.match(/(\d{1,2})\s*월/);if(!m)return'';
  const M=+m[1],n=today();for(let y=n.getFullYear();y>n.getFullYear()-6;y--){if(y===n.getFullYear()&&M>n.getMonth()+1)continue;if(!wd1||'일월화수목금토'[new Date(y,M-1,1).getDay()]===wd1)return`${y}-${smP2(M)}`}return''}
async function smParse(buf,fname){const wb=await smBook(new Uint8Array(buf)),people=new Map(),P=n=>{const k=swNorm(n);if(!people.has(k))people.set(k,{k,nm:n,grid:null,att:null});return people.get(k)};let ym='',gridSheet='',attSheet='',wd1='',title='';
  for(const n of wb.SheetNames){const ws=wb.Sheets[n];if(!ws||!ws['!ref'])continue;const R=XLSX.utils.decode_range(ws['!ref']);
    if(!gridSheet){let hr=-1,cs=[];for(let r=0;r<8&&hr<0;r++){cs=[];for(let c=0;c<=Math.min(R.e.c,120);c++)if(String(smV(ws,r,c)).trim()==='근무시간')cs.push(c);if(cs.length)hr=r}
      if(hr>0){gridSheet=n;const rows={};for(let r=hr+1;r<hr+36;r++){const d=smV(ws,r,0);if(typeof d==='number'&&d>=1&&d<=31&&!rows[d]){rows[d]=r;if(d===1)wd1=String(smV(ws,r,1)).trim().slice(0,1)}}title=smV(ws,0,0);
        cs.forEach(c=>{const nm=smName(smV(ws,hr-1,c));if(!nm)return;const days={};Object.entries(rows).forEach(([d,r])=>{const t=String(smV(ws,r,c)).trim(),h=[1,2,3,4].map(k=>smN(smV(ws,r,c+k)));days[d]={t,h,refs:[0,1,2,3,4].map(k=>XLSX.utils.encode_cell({r,c:c+k}))}});P(nm).grid={days}})}}
    if(!attSheet&&n.trim()==='근태표'){let dr=-1;const col={};for(let r=0;r<12&&dr<0;r++){let k=0;for(let c=7;c<=37;c++){const v=smV(ws,r,c);if(v===c-6)k++}if(k>=20)dr=r}
      if(dr>=0){for(let c=7;c<=37;c++){const v=smV(ws,dr,c);if(typeof v==='number'&&v>=1&&v<=31)col[v]=c}
        for(let r=dr+1;r<=R.e.r;r++){const nm=smName(smV(ws,r,1));if(!nm||String(smV(ws,r,6)).trim()!=='출근')continue;attSheet=n;const days={};
          Object.entries(col).forEach(([d,c])=>{days[d]={code:String(smV(ws,r,c)).trim(),v:[1,2,3,4].map(k=>smN(smV(ws,r+k,c))),late:smN(smV(ws,r+5,c)),refs:[0,1,2,3,4].map(k=>XLSX.utils.encode_cell({r:r+k,c}))}});
          P(nm).att={days,dept:String(smV(ws,r,3)).trim(),hire:swToYmd(smV(ws,r,4)),retire:swToYmd(smV(ws,r,5))}}}}}
  if(!gridSheet&&!attSheet)throw new Error('석문 근무내역(휴일·잔업 근무일지)이나 도급비 파일이 아닌 것 같습니다.');
  ym=smYm(fname,title,wd1);if(!ym)throw new Error('몇 월 파일인지 못 찾았습니다. 파일 이름에 「2026년 11월」처럼 넣어 주세요.');
  // 도급비 청구내역의 부서명·입사일·퇴사일
  const bn=wb.SheetNames.find(n=>/^청구내역/.test(n));if(bn){const ws=wb.Sheets[bn];for(let r=7;r<40;r++){const p=people.get(swNorm(smName(smV(ws,r,2))));if(!p)continue;p.dept=String(smV(ws,r,1)).trim();const q=v=>{const m=String(v||'').match(/^(\d\d)\.(\d\d)\.(\d\d)$/);return m?`20${m[1]}-${m[2]}-${m[3]}`:swToYmd(v)};p.hire=q(smV(ws,r,4));p.retire=q(smV(ws,r,5))}}
  // 근태표 바깥(퇴사 등으로 빈 줄)에 이름만 있는 사람은 뺌
  const L=[...people.values()].filter(p=>(p.att&&Object.values(p.att.days).some(x=>x.code||x.v.some(Boolean)))||(p.grid&&(!attSheet||p.att)));
  if(!L.length)throw new Error('파일에서 사람을 못 찾았습니다.');return{ym,gridSheet,attSheet,people:L}}
// 가치업: 시트 = 「석문_이름_전화」. 시트 이름이 석문·삼일인 것만
const smGName=s=>{const m=String(s||'').match(/^\s*(석문|삼일)(?:\(주\))?[\s_]+([^\s_\d]+)/);return m?m[2]:''};
async function smParseG(files){const g={};for(const f of files){const wb=await smBook(new Uint8Array(await f.arrayBuffer()));
    for(const n of wb.SheetNames){const nm=smGName(n);if(!nm)continue;const ws=wb.Sheets[n];if(!ws['!ref'])continue;const R=XLSX.utils.decode_range(ws['!ref']),o=g[nm]=g[nm]||{};
      const ser=v=>{if(typeof v==='number')return v;const m=String(v||'').match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?/);return m?Date.UTC(+m[1],m[2]-1,+m[3],+(m[4]||0),+(m[5]||0))/864e5+25569:null};
      for(let r=1;r<=R.e.r;r++){const a=ser(smV(ws,r,0)),i=ser(smV(ws,r,3)),e=ser(smV(ws,r,4));if(a==null||a<40000||i==null||e==null)continue;const d0=Math.floor(a+1e-6),d=new Date((d0-25569)*864e5).toISOString().slice(0,10),min=x=>Math.round(((x<1?x+d0:x)-d0)*1440);
        const I=min(i),E=min(e);if(E<=I)continue;o[d]=o[d]?[Math.min(o[d][0],I),Math.max(o[d][1],E)]:[I,E]}}}
  return g}
/* ---------- 비교 ---------- */
// 이름 철자가 조금 달라도(예: 끝 받침) 한 글자까지는 같은 사람으로 봄. 그 밖은 화면에서 고름
function smDist(a,b){a=[...a.normalize('NFD')];b=[...b.normalize('NFD')];const D=Array.from({length:a.length+1},(_,i)=>[i]);for(let j=0;j<=b.length;j++)D[0][j]=j;for(let i=1;i<=a.length;i++)for(let j=1;j<=b.length;j++)D[i][j]=Math.min(D[i-1][j]+1,D[i][j-1]+1,D[i-1][j-1]+(a[i-1]===b[j-1]?0:1));return D[a.length][b.length]}
function smNear(nm,list){const k=swNorm(nm),e=list.find(x=>swNorm(x)===k);if(e)return e;const c=list.filter(x=>swNorm(x).length>=3&&k.length>=3&&smDist(swNorm(x),k)<=2);return c.length===1?c[0]:''}
function smGOf(p){const pr=sm.p.pair[p.k];if(pr!==undefined)return pr;return smNear(p.nm,Object.keys(sm.g||{}))}
function smRec(p,ymd){const n=smGOf(p);return n&&sm.g?.[n]?.[ymd]||null}
const smOff=ymd=>{const w=smWd(ymd);return w===0||w===6||SM_HOL.has(ymd)};
/* 출퇴근 → 시간. 업체 파일 방식: 평일 18시부터 잔업(17:30~18:00까지만 하면 0.5), 22시 뒤는 야간. 토·공휴일은 17:30까지 특근 8, 18시부터 특근잔업 */
function smCalc(ymd,rec){if(!rec)return{h:[0,0,0,0],v:[0,0,0,0]};const e=Math.floor((rec[1]+(+sm.p.grace||0))/30)/2,ot=Math.max(0,Math.min(e,22)-18),nt=Math.max(0,e-22);
  if(!smOff(ymd)){const o=e===18?0.5:ot;return{h:[o,nt,0,0],v:[o+nt,0,0,nt]}}
  if(e>=17.5)return{h:[0,ot,nt,1],v:[0,8,ot+nt,nt]};const s=Math.max(8.5,Math.ceil((rec[0]-5)/30)/2),t=Math.max(0,Math.min(8,e-s-(s<12&&e>13?1:0)));return{h:[t,0,0,0],v:[0,t,0,0]}}
const smEq=(a,b)=>a.every((x,i)=>Math.abs(x-b[i])<0.001);
const smGridV=(ymd,h)=>smOff(ymd)||h[3]?[0,8*h[3]+h[0],h[1]+h[2],h[2]]:[h[0]+h[1],0,0,h[1]];
const SM_LV=/^(유급|연차|년차|월차|생차|특차|반차|휴가)/,SM_AB=/^(무급|결근|무휴)/;
function smCompare(){const M=sm.M,out={diffs:[],marks:{},notes:[],noG:[]};if(!M)return out;const last=smLast(M.ym),mark=(s,r)=>{(out.marks[s]=out.marks[s]||new Set()).add(r)};
  M.people.forEach(p=>{const gn=smGOf(p);if(!gn||!sm.g?.[gn]||!Object.keys(sm.g[gn]).some(d=>d.startsWith(M.ym))){out.noG.push(p);return}const emp=smEmp(p);
    for(let d=1;d<=last;d++){const ymd=smYmd(M.ym,d),rec=smRec(p,ymd),c=smCalc(ymd,rec),w=smWd(ymd),G=p.grid?.days[d],A=p.att?.days[d];let df=[];
      if(emp.hire&&ymd<emp.hire&&!rec||emp.retire&&ymd>emp.retire&&!rec)continue;
      if(G){const bad=G.h.map((x,i)=>Math.abs(x-c.h[i])>0.001),lv=/연차|결근|휴가|무급/.test(G.t);
        if(bad.some(Boolean)||(lv&&rec)){df.push('g');const blank=!G.t&&!G.h.some(Boolean),none=!c.h.some(Boolean);if(blank||none||(lv&&rec))G.refs.forEach(r=>mark(M.gridSheet,r));else{mark(M.gridSheet,G.refs[0]);bad.forEach((b,i)=>b&&mark(M.gridSheet,G.refs[i+1]))}}}
      if(A){const bad=A.v.map((x,i)=>Math.abs(x-c.v[i])>0.001),work=/^(주|야)$/.test(A.code),cb=!smOff(ymd)&&((work&&!rec)||(!work&&rec&&A.code!=='주휴'));
        if(cb){df.push('c');mark(M.attSheet,A.refs[0])}if(bad.some(Boolean)){df.push('a');bad.forEach((b,i)=>b&&mark(M.attSheet,A.refs[i+1]))}}
      if(rec&&!smOff(ymd)){if(rec[0]>510)out.notes.push(`${p.nm} ${+M.ym.slice(5)}/${d} 출근 ${smHm(rec[0])} (08:30 지나서)`);if(rec[1]<1048)out.notes.push(`${p.nm} ${+M.ym.slice(5)}/${d} 퇴근 ${smHm(rec[1])} (17:30 전)`)}
      if(!A&&G&&!rec&&!smOff(ymd)&&!G.t)out.notes.push(`${p.nm} ${+M.ym.slice(5)}/${d} 가치업 기록 없음 → 명세서에서 연차로 뺐습니다 (아니면 명세서의 「기본시간」을 고쳐 주세요)`);
      if(df.length){const v=A?A.v:smGridV(ymd,G.h),code=A?.code||G?.t||'';out.diffs.push({key:`${p.k}|${d}`,p,d,w,rec,v,c:c.v,code,t:G?.t||'',inner:!!(A&&G&&!smEq(A.v,smGridV(ymd,G.h)))})}}});
  return out}
const smLab=v=>SM_F.map((f,i)=>v[i]?`${f} ${+v[i].toFixed(2)}`:'').filter(Boolean).join(' · ');
function smWhy(x){const L=[];if(x.rec&&!x.code&&!x.v.some(Boolean))L.push('업체 파일에 빠짐');else if(!x.rec&&(x.v.some(Boolean)||/^(주|야)$/.test(x.code)))L.push('가치업 기록 없음');
  else{SM_F.forEach((f,i)=>{const k=+(x.v[i]-x.c[i]).toFixed(2);if(k)L.push(`${f} ${Math.abs(k)}시간 ${k>0?'많음':'적음'}`)});if(x.rec&&!smOff(smYmd(sm.ym,x.d))&&(SM_LV.test(x.code)||SM_AB.test(x.code)))L.push(`${x.code}인데 출근함`)}
  if(x.inner)L.push('휴일잔업 시트와 근태표가 서로 다름');return L.join(', ')||'다름'}
/* ---------- 노란색 칠하기: .xlsx (압축 안의 시트·스타일 글자만 고침) ---------- */
async function smYellowXlsx(buf,marks){await pyZipLib();const zip=await JSZip.loadAsync(buf),{path}=await swPaths(zip);let st=await zip.file('xl/styles.xml').async('string');
  const fm=st.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/),xm=st.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/);if(!fm||!xm)throw new Error('파일의 칸 모양을 읽지 못했습니다.');
  const nf=(fm[1].match(/<fill\b[^>]*>|<fill\/>/g)||[]).length,xfs=xm[1].match(/<xf\b[^>]*\/>|<xf\b[^>]*[^/]>[\s\S]*?<\/xf>/g)||[],add=[],map=new Map();
  const yx=s=>{s=+s||0;if(!map.has(s)){let x=xfs[s]||xfs[0];const h=x.match(/^<xf\b[^>]*>/)[0];let n=h.replace(/\sfillId="\d+"/,'').replace(/\sapplyFill="\w+"/,'').replace(/^<xf/,`<xf fillId="${nf}" applyFill="1"`);map.set(s,xfs.length+add.length);add.push(n+x.slice(h.length))}return map.get(s)};
  for(const[sn,refs]of Object.entries(marks)){const p=path[sn];if(!p)throw new Error(`시트 「${sn}」를 못 찾았습니다.`);let x=await zip.file(p).async('string');const left=new Set(refs);
    x=x.replace(/<c\b([^>]*?)(\/?)>/g,(all,at,end)=>{const m=at.match(/\sr="([A-Z]+\d+)"/);if(!m||!left.has(m[1]))return all;left.delete(m[1]);const s=(at.match(/\ss="(\d+)"/)||[])[1],n=yx(s);return`<c${s==null?`${at} s="${n}"`:at.replace(/\ss="\d+"/,` s="${n}"`)}${end}>`});
    if(left.size)throw new Error(`칸을 못 찾았습니다: ${[...left].slice(0,5).join(', ')}`);zip.file(p,x,{createFolders:false})}
  st=st.replace(fm[0],()=>fm[0].replace(/count="\d+"/,`count="${nf+1}"`).replace(/<\/fills>$/,'<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill></fills>'));
  st=st.replace(xm[0],()=>xm[0].replace(/count="\d+"/,`count="${xfs.length+add.length}"`).replace(/<\/cellXfs>$/,()=>add.join('')+'</cellXfs>'));zip.file('xl/styles.xml',st,{createFolders:false});
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE'})}
/* ---------- 노란색 칠하기: .xls (통합문서 안에 「같은 모양 + 노란 바탕」 모양을 더하고, 고른 칸의 모양 번호만 바꿈) ---------- */
function smBiff(src,marks){const d=new Uint8Array(src),v=new DataView(d.buffer),u16=o=>v.getUint16(o,true),u32=o=>v.getUint32(o,true),w16=(o,x)=>v.setUint16(o,x,true),w32=(o,x)=>v.setUint32(o,x>>>0,true);
  const rec=[];for(let i=0;i+4<=d.length;){const t=u16(i),l=u16(i+2);if(i+4+l>d.length)break;rec.push({t,o:i,l});i+=4+l}
  const G=[];for(const r of rec){G.push(r);if(r.t===0x0A)break}if(G.some(r=>r.t===0x2F))throw new Error('비밀번호가 걸린 파일입니다.');if(u16(4)!==0x600)throw new Error('너무 옛날 엑셀 형식입니다. 엑셀에서 다시 저장해 주세요.');
  const xf=G.filter(r=>r.t===0xE0),bs=G.filter(r=>r.t===0x85),pal=G.find(r=>r.t===0x92),crc=G.find(r=>r.t===0x87C);let icv=13;
  if(pal){const n=u16(pal.o+4);for(let i=0;i<n;i++){const o=pal.o+6+i*4;if(d[o]===255&&d[o+1]===255&&d[o+2]===0){icv=8+i;break}}}
  const sheet=n=>{for(const r of bs){const c=d[r.o+10],f=d[r.o+11]&1;let s='';for(let i=0;i<c;i++)s+=String.fromCharCode(f?u16(r.o+12+i*2):d[r.o+12+i]);if(s===n)return u32(r.o+4)}return-1};
  const add=[],map=new Map(),yx=ix=>{if(!map.has(ix)){const r=xf[ix],b=d.slice(r.o,r.o+4+r.l),q=new DataView(b.buffer);q.setUint32(18,((q.getUint32(18,true)&0x03FFFFFF)|(1<<26))>>>0,true);q.setUint16(22,(q.getUint16(22,true)&0xC000)|icv|(65<<7),true);b[13]|=0x40;map.set(ix,xf.length+add.length);add.push(b)}return map.get(ix)};
  for(const[sn,refs]of Object.entries(marks)){const want=new Set(refs);let i=sheet(sn),dep=0;if(i<0)throw new Error(`시트 「${sn}」를 못 찾았습니다.`);
    while(i+4<=d.length){const t=u16(i),l=u16(i+2),p=i+4;if(t===0x809)dep++;if(t===0x0A&&--dep===0)break;
      if(dep===1){const set=(r,c,o)=>{const a=XLSX.utils.encode_cell({r,c});if(want.has(a)){w16(o,yx(u16(o)));want.delete(a)}};
        if([0x06,0x201,0x203,0x204,0x205,0x27E,0xFD,0xD6].includes(t))set(u16(p),u16(p+2),p+4);
        else if(t===0xBE||t===0xBD){const r=u16(p),c0=u16(p+2),st=t===0xBE?2:6;for(let k=0;k<(l-6)/st;k++)set(r,c0+k,p+4+k*st)}}
      i=p+l}
    if(want.size)throw new Error(`칸을 못 찾았습니다: ${[...want].slice(0,5).join(', ')}`)}
  const lx=xf[xf.length-1],at=lx.o+4+lx.l,sh=add.reduce((t,b)=>t+b.length,0);
  bs.forEach(r=>w32(r.o+4,u32(r.o+4)+sh)); // 뒤로 밀린 만큼 위치 값 고침
  rec.forEach(r=>{if(r.t===0x20B){for(let o=r.o+16;o+4<=r.o+4+r.l;o+=4)if(u32(o))w32(o,u32(o)+sh)}else if(r.t===0xFF){for(let o=r.o+6;o+8<=r.o+4+r.l;o+=8)w32(o,u32(o)+sh)}});
  const out=new Uint8Array(d.length+sh);out.set(d.subarray(0,at));let q=at;add.forEach(b=>{out.set(b,q);q+=b.length});out.set(d.subarray(at),q);
  if(crc){const T=[];for(let i=0;i<256;i++){let x=(i<<24)>>>0;for(let b=0;b<8;b++)x=x&0x80000000?((x<<1)^0xAF)>>>0:(x<<1)>>>0;T[i]=x&0xFFFF}let c=0;const eat=(a,s,e)=>{for(let k=s;k<e;k++)c=((c<<8)^T[((c>>>24)^a[k])&255])>>>0};
    xf.forEach(r=>eat(d,r.o+4,r.o+4+r.l));add.forEach(b=>eat(b,4,b.length));const o=crc.o+sh,z=new DataView(out.buffer);z.setUint16(o+18,xf.length+add.length,true);z.setUint32(o+20,c,true)}
  return out}
// .xls 겉 껍데기(여러 조각을 담는 틀)는 그대로 두고 통합문서 조각만 제자리에 씀 (매크로·그림·속성 조각은 안 건드림)
function smCfbPut(buf,fn){const f=new Uint8Array(buf),v=new DataView(f.buffer,f.byteOffset,f.length),SS=1<<v.getUint16(30,true),END=0xFFFFFFFE,FREE=0xFFFFFFFF,off=s=>(s+1)*SS,N=SS/4;
  const fatS=[];for(let i=0;i<109;i++){const s=v.getUint32(76+i*4,true);if(s<0xFFFFFFFA)fatS.push(s)}let ds=v.getUint32(68,true);while(ds<0xFFFFFFFA){for(let i=0;i<N-1;i++){const s=v.getUint32(off(ds)+i*4,true);if(s<0xFFFFFFFA)fatS.push(s)}ds=v.getUint32(off(ds)+(N-1)*4,true)}
  const fatO=s=>off(fatS[Math.floor(s/N)])+(s%N)*4,next=s=>v.getUint32(fatO(s),true),chain=s=>{const r=[];while(s<0xFFFFFFFA){r.push(s);s=next(s);if(r.length>1e6)throw new Error('파일이 깨져 있습니다.')}return r};
  let ent=-1;for(const s of chain(v.getUint32(48,true)))for(let o=off(s);o<off(s)+SS;o+=128){const l=v.getUint16(o+64,true)/2-1;let n='';for(let i=0;i<l;i++)n+=String.fromCharCode(v.getUint16(o+i*2,true));if(n==='Workbook')ent=o}
  if(ent<0)throw new Error('엑셀 97-2003(.xls) 통합문서가 아닙니다.');const size=v.getUint32(ent+120,true),ch=chain(v.getUint32(ent+116,true)),st=new Uint8Array(ch.length*SS);ch.forEach((s,i)=>st.set(f.subarray(off(s),off(s)+SS),i*SS));
  const nw=fn(st.slice(0,size)),need=Math.ceil(nw.length/SS),total=Math.floor((f.length-512)/SS);let end=total;
  while(ch.length<need){const s=end++;if(Math.floor(s/N)>=fatS.length||next(s)!==FREE)return null;v.setUint32(fatO(ch[ch.length-1]),s,true);v.setUint32(fatO(s),END,true);ch.push(s)}
  const out=new Uint8Array(Math.max(f.length,off(end)));out.set(f);const pad=new Uint8Array(ch.length*SS);pad.set(nw);ch.forEach((s,i)=>out.set(pad.subarray(i*SS,i*SS+SS),off(s)));new DataView(out.buffer).setUint32(ent+120,nw.length,true);return out}
function smYellowXls(buf,marks){const r=smCfbPut(buf.slice(0),st=>smBiff(st,marks));if(r)return r;
  const cfb=XLSX.CFB.read(new Uint8Array(buf),{type:'array'}),e=XLSX.CFB.find(cfb,'Workbook');e.content=smBiff(new Uint8Array(e.content),marks);e.size=e.content.length;return new Uint8Array(XLSX.CFB.write(cfb,{type:'array'}))}
async function smYellow(buf,marks){await pyLib();const u=new Uint8Array(buf);return u[0]===0x50?smYellowXlsx(buf,marks):smYellowXls(buf,marks)}
function smDown(u8,name){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([u8],{type:/\.xls$/i.test(name)?'application/vnd.ms-excel':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}
/* ---------- 급여명세서 계산 ---------- */
function smEmp(p){const L=employees.filter(e=>siteOf(e)===SM_CO),n=smNear(p.nm,[...new Set(L.map(e=>String(e.name||'')))])||(smGOf(p)?smNear(smGOf(p),[...new Set(L.map(e=>String(e.name||'')))]):''),e=n?L.filter(x=>x.name===n).sort((a,b)=>String(b.hire_date||'').localeCompare(String(a.hire_date||'')))[0]:null;
  const ds=a=>a?String(a).slice(0,10):'';return{e,hire:p.att?.hire||p.hire||ds(e?.hire_date),retire:p.att?.retire||p.retire||ds(e?.termination_date),dept:p.dept||p.att?.dept||e?.department||'',names:[...new Set([p.nm,smGOf(p),e?.name].filter(Boolean).map(swNorm))]}}
function smDays(p){const ym=sm.M.ym,last=smLast(ym),emp=smEmp(p),out={},gn=smGOf(p),has=!!(gn&&sm.g?.[gn]&&Object.keys(sm.g[gn]).some(d=>d.startsWith(ym)));
  for(let d=1;d<=last;d++){const ymd=smYmd(ym,d),A=p.att?.days[d],G=p.grid?.days[d],rec=smRec(p,ymd),off=smOff(ymd),w=smWd(ymd);let v=A?A.v.slice():G?smGridV(ymd,G.h):[0,0,0,0],code='',st='';
    const inside=!(emp.hire&&ymd<emp.hire)&&!(emp.retire&&ymd>emp.retire);
    if(!off){const c=A?A.code:G?.t||'';if(SM_LV.test(c))st='lv';else if(SM_AB.test(c))st='ab';else if(!inside||c==='퇴사')st='out';else if(!A&&!c&&has&&!rec)st='lv';else st='in'}
    else if(inside&&w!==0&&w!==6)st='hol';
    if(sm.p.pick[`${p.k}|${d}`]==='g'){v=smCalc(ymd,rec).v;if(!off&&inside)st=rec?'in':'lv'}
    out[d]={v,st,late:A?.late||0,off,w,inside}}return{days:out,emp}}
/* 기본 시간 = 8 × (평일 근무일 + 공휴일 + 주휴). 1년 안 된 사람이 쓴 연차·결근은 그날과 그 주 일요일 주휴를 뺌(파일 12달 확인). 1년 되는 달부터는 연차를 안 뺌 */
function smBase(p){const ym=sm.M.ym,last=smLast(ym),{days,emp}=smDays(p),yr=emp.hire?`${+emp.hire.slice(0,4)+1}${emp.hire.slice(4,7)}`:'',paid=yr&&ym>=yr,lost=[];let n=0,full=0;
  for(let d=1;d<=last;d++){const x=days[d],ymd=smYmd(ym,d);if(x.w!==6)full++;
    if(x.w===6)continue;if(x.w!==0){if(x.st==='in'||x.st==='hol'||(x.st==='lv'&&paid))n++;else if(x.st==='lv'||x.st==='ab'){lost.push(ymd);x.cut=1}continue}
    let ok=x.inside;for(let k=1;k<=6&&ok;k++){const q=smAdd(ymd,-k);if(smWd(q)===6)continue;if(emp.hire&&q<emp.hire){ok=false;break}
      if(q.startsWith(ym)){const y=days[+q.slice(8)];if(y.st==='ab'||(y.st==='lv'&&!paid))ok=false}
      else{const pl=sm.prevLv[p.k],gn=smGOf(p),g=gn&&sm.g?.[gn],pm=g&&Object.keys(g).some(z=>z.startsWith(q.slice(0,7)));if(pl?pl.includes(q):(pm&&!smOff(q)&&!g[q]&&!paid))ok=false}}
    if(ok){n++;x.wk=1}}
  return{H:n*8,F:full*8,days,emp,lost,absent:lost.length>0,paid}}
const smHas=v=>v!==''&&v!=null;
function smSlip(p){const s=sm.p.s[p.k]||{},b=smBase(p),ym=sm.M.ym,sum=i=>Object.values(b.days).reduce((t,x)=>t+(x.v[i]||0),0),num=(v,d)=>smHas(v)?+v||0:d;
  const W=num(s.w,SM_WAGE),I=num(s.h,b.H),N=sum(0),O=sum(1),P=sum(2),Q=sum(3),M=num(s.late,Object.values(b.days).reduce((t,x)=>t+x.late,0));
  const allMonth=(!b.emp.hire||b.emp.hire<=`${ym}-01`)&&(!b.emp.retire||b.emp.retire>=smYmd(ym,smLast(ym))),mk=allMonth&&!b.absent;
  const man=num(s.man,mk?W*8:0),cashA=num(s.cash,man>0?SM_CASH:0),cash=sm.p.cash?cashA:0,out=b.emp.retire&&b.emp.retire<smYmd(ym,smLast(ym)),dormP=num(s.dp,out?0:Math.floor(100000/b.F*I)),xa=num(s.xa,0);
  const pay=slDown(Math.round((W*I+N*W*1.5+O*W*1.5+P*W*2+Q*W*0.5+man+cash+dormP+xa)*100)/100);
  const SH=gbShares(SM_CO,ym);let sh=null;b.emp.names.forEach(n=>{if(!sh&&SH.has(n))sh=SH.get(n)});const adv=b.emp.names.reduce((t,n)=>t+gbAdvSum(SM_CO,ym,n),0),late=M*W,D={rent:sh?.rent||0,elec:sh?.elec||0,gas:sh?.gas||0,water:sh?.water||0};
  const tax=Math.round(pay*0.033/10)*10,ded=D.rent+D.elec+D.gas+D.water+late+adv+num(s.o1a,0)+num(s.o2a,0)+tax;
  return{p,s,b,out,W,I,N,O,P,Q,M,late,man,cash,cashA,dormP,xa,pay,sh,D,adv,tax,ded,net:slDown(pay-ded)}}
/* ---------- 화면 ---------- */
function renderSmView(){if(!smIsTab())return;showErpView('smView');show($('addBtn'),false);if(!sm.p)sm.p=smNewP();if(sm.saved===null){smList(true);return}smUi();smGcuTry()}
function smUi(){if(!smIsTab())return;const f=t=>{const d=new Date(t);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${smP2(d.getHours())}:${smP2(d.getMinutes())}`};
  $('smSaved').innerHTML=`<option value="">${sm.saved?.length?'저장한 달 고르기':'저장한 달 없음'}</option>`+(sm.saved||[]).map(x=>`<option value="${esc(x.ym)}"${x.ym===sm.ym?' selected':''}>${esc(x.ym.slice(0,4))}년 ${+x.ym.slice(5)}월 · ${esc(f(x.saved_at))}${x.saved_by?' '+esc(x.saved_by):''}</option>`).join('');
  $('smNameB').textContent=sm.M?`✓ ${sm.fname} · ${+sm.ym.slice(5)}월 · ${sm.M.people.length}명`:'근무내역(.xlsx)이나 도급비(.xls)를 넣으세요';$('smNameG').textContent=sm.g?`✓ ${sm.gname} · 석문 ${Object.keys(sm.g).length}명`:'눌러서 고르거나 끌어다 놓기 (여러 개 가능)';
  show($('smBody'),!!sm.M);if(!sm.M)return;document.querySelectorAll('#smTabs [data-smtab]').forEach(b=>b.classList.toggle('on',b.dataset.smtab===smTab));
  if(smTab==='slip'){if(!gbReady(SM_CO,sm.ym)){$('smOut').innerHTML='<p class="py-help">가불·기숙사 공제를 불러오는 중…</p>';const y=sm.ym;gbLoad(SM_CO,y).then(()=>{if(smIsTab()&&sm.ym===y)smUi()});return}keepScroll('smOut',()=>smTab+'|'+sm.ym,()=>{$('smOut').innerHTML=smSlipTab()});return}
  keepScroll('smOut',()=>smTab+'|'+sm.ym,()=>{$('smOut').innerHTML=smCmpTab()})}
function smPairHtml(){if(!sm.g)return'';const gs=Object.keys(sm.g),used=new Set();const L=sm.M.people.map(p=>{const g=smGOf(p);if(g)used.add(g);return{p,g}}),odd=L.filter(x=>!x.g||swNorm(x.g)!==swNorm(x.p.nm));if(!odd.length)return'';
  return`<div class="py-pair"><b>이름 맞추기</b> ${odd.map(({p,g})=>`<label>업체 ${esc(p.nm)} = 가치업 <select data-smpair="${esc(p.k)}"><option value="">없음</option>${gs.map(n=>`<option${n===g?' selected':''}>${esc(n)}</option>`).join('')}</select></label>`).join('')}</div>`}
function smCmpTab(){if(!sm.g)return'<div class="ml-msg">② 가치업 근무기록을 넣으면 업체 파일과 날마다 비교합니다.</div>';const R=smCompare(),ym=sm.ym,M=+ym.slice(5),W='일월화수목금토';
  return`${smPairHtml()}${R.noG.length?`<p class="sws-warn">가치업에 ${M}월 기록이 없어 비교 못 한 사람: ${R.noG.map(p=>esc(p.nm)).join(', ')}</p>`:''}
  <div class="py-bar"><span>다른 날 <b class="${R.diffs.length?'sm-ng':'sm-ok'}">${R.diffs.length}건</b></span><label title="가치업 퇴근이 30분 단위보다 이만큼 모자라도 채운 것으로 봄 (예: 21:58 → 22:00)">퇴근 여유 <select id="smGrace">${[0,2,5,10].map(n=>`<option value="${n}"${+sm.p.grace===n?' selected':''}>${n}분</option>`).join('')}</select></label><button type="button" class="primary sm" id="smYellow"${R.diffs.length?'':' disabled'}>노란색 표시해서 받기</button></div>
  ${R.diffs.length?`<div class="py-wrap"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>업체 파일</th><th>가치업</th><th>다른 점</th><th>명세서에 쓸 값</th></tr></thead><tbody>${R.diffs.map(x=>{const g=sm.p.pick[x.key]==='g';return`<tr${g?' class="done"':''}><td>${M}/${x.d} (${W[x.w]})</td><td>${esc(x.p.nm)}</td><td>${esc(x.t||(x.v.some(Boolean)?'':x.code)||(x.v.some(Boolean)?'':'빈칸'))}<small>${esc(smLab(x.v))}</small></td><td>${x.rec?`${smHm(x.rec[0])}~${smHm(x.rec[1])}`:'기록 없음'}<small>${esc(smLab(x.c))}</small></td><td class="ng">${esc(smWhy(x))}</td>
    <td class="py-pick"><button type="button" class="${g?'':'on'}" data-smpick="${esc(x.key)}" data-v="f">업체대로</button><button type="button" class="${g?'on':''}" data-smpick="${esc(x.key)}" data-v="g">가치업대로</button></td></tr>`}).join('')}</tbody></table></div>
  <p class="py-help">받는 파일은 업체가 준 파일 그대로이고, 다른 칸만 노란색이 됩니다. 값은 바꾸지 않습니다. 「명세서에 쓸 값」은 급여명세서 계산에만 씁니다.</p>`:`<div class="ml-msg">${R.noG.length===sm.M.people.length?'비교할 가치업 기록이 없습니다.':'업체 파일과 가치업이 모두 같습니다.'}</div>`}
  ${R.notes.length?`<div class="sws-card"><div class="sws-h"><b>확인해 볼 것 ${R.notes.length}건</b> <span>노란색으로 칠하지는 않습니다</span></div>${R.notes.map(n=>`<p class="sws-note">${esc(n)}</p>`).join('')}</div>`:''}`}
function smSlipTab(){const L=sm.M.people.map(smSlip),X=sm.p,who=L.some(c=>c.p.k===smWho)?smWho:'';
  const inp=(c,k,auto,cls='')=>`<input class="sm-in ${cls}" data-n="${esc(c.p.k)}" data-k="${k}" value="${esc(smHas(c.s[k])?(/l$/.test(k)?c.s[k]:slN(c.s[k])):'')}" placeholder="${auto==null||auto===''?'':esc(typeof auto==='number'?auto.toLocaleString('ko-KR'):auto)}"${/l$/.test(k)?'':' inputmode="decimal"'}>`;
  const seen=new Set(L.flatMap(c=>c.b.emp.names)),lost=[...new Set([...gbData(SM_CO,sm.ym).adv.map(x=>x.nm),...[...gbShares(SM_CO,sm.ym).values()].map(x=>x.nm)].filter(n=>n&&!seen.has(swNorm(n))))],noHire=L.filter(c=>!c.b.emp.hire).map(c=>c.p.nm),gone=L.filter(c=>c.out).map(c=>c.p.nm);
  return`${smPairHtml()}<div class="sws-card"><div class="sws-h"><b>이달 급여</b> <span>기숙사비·전기세·가스비와 선지급은 왼쪽 「기숙사 공제」·「가불」에서 들어옵니다. 노란 칸은 회색 숫자가 자동 계산값이고, 다르면 직접 넣으세요.</span></div>
  ${lost.length?`<p class="sws-warn">가불·기숙사에 넣었는데 이 명세서에 없는 이름: ${lost.map(esc).join(', ')}</p>`:''}${noHire.length?`<p class="sws-warn">입사일을 모르는 사람: ${noHire.map(esc).join(', ')} (직원 목록에 석문으로 등록하면 연차·만근을 정확히 계산합니다)</p>`:''}${gone.length?`<p class="sws-warn">이달 퇴사: ${gone.map(esc).join(', ')} — 기숙사비 지원은 0으로 두었습니다. 주려면 노란 칸에 넣으세요.</p>`:''}
  <div class="sws-scroll"><table class="sws-ded sm-t"><thead><tr><th>이름</th><th>시급</th><th>기본시간</th><th>연장</th><th>특근</th><th>특근연장</th><th>심야</th><th>지각/조퇴</th><th>만근수당</th><th>만근 현금</th><th>기숙사비<br>지원</th><th>기숙사비</th><th>전기세</th><th>가스비</th><th>선지급</th><th>기타 공제<br>(이름·금액)</th><th>기타 지급<br>(이름·금액)</th><th>실수령</th></tr></thead><tbody>${L.map(c=>`<tr><td class="l">${esc(c.p.nm)}${c.b.lost.length?`<br><span class="sws-tag sm-lv" title="${esc(c.b.lost.join(', '))}">빠진 날 ${c.b.lost.map(d=>+d.slice(8)+'일').join('·')}</span>`:''}</td><td class="in">${inp(c,'w',SM_WAGE)}</td><td class="in">${inp(c,'h',c.b.H)}</td>${[c.N,c.O,c.P,c.Q].map(v=>`<td class="r">${v||''}</td>`).join('')}<td class="in">${inp(c,'late',c.M||'')}</td><td class="r">${slN(c.man||'')}</td><td class="in">${inp(c,'cash',c.man>0?SM_CASH:'')}</td><td class="in">${inp(c,'dp',c.dormP||'')}</td>${['rent','elec','gas'].map(k=>`<td class="r">${slN(Math.round(c.D[k])||'')}</td>`).join('')}<td class="r">${slN(c.adv||'')}</td><td class="in two">${inp(c,'o1l','','lab')}${inp(c,'o1a')}</td><td class="in two">${inp(c,'xl','','lab')}${inp(c,'xa')}</td><td class="r net">${slN(c.net)}</td></tr>`).join('')}</tbody></table></div></div>
  <div class="py-bar sws-bar2"><label>급여지급일 <input type="date" class="dg-in" id="smPay" value="${esc(X.pay||smPayDef())}"></label><label><input type="checkbox" id="smCash"${X.cash?' checked':''}> 만근 현금 넣은 명세서</label><label>사람 <select id="smWho"><option value="">전체 ${L.length}명</option>${L.map(c=>`<option value="${esc(c.p.k)}"${c.p.k===who?' selected':''}>${esc(c.p.nm)}</option>`).join('')}</select></label><span class="sws-sum">실수령 합계 <b>${slN(L.reduce((t,c)=>t+c.net,0))}</b></span><button type="button" class="ghost sm" id="smPrint">인쇄</button><button type="button" class="primary sm" id="smXlsx">명세서 엑셀 받기</button></div>
  <div class="sws-wrap" id="smWrap">${L.filter(c=>!who||c.p.k===who).map(smSlipHtml).join('')}</div>`}
const smPayDef=()=>{const Y=+sm.ym.slice(0,4),M=+sm.ym.slice(5);return M===12?`${Y+1}-01-10`:`${Y}-${smP2(M+1)}-10`},smPay=()=>sm.p.pay||smPayDef();
function smRows(c){const L=[['기본급(H)',c.I,c.I*c.W],['연장수당(H)',c.N,c.N*c.W*1.5],['특근수당(H)',c.O,c.O*c.W*1.5],['특근연장 수당(H)',c.P,c.P*c.W*2],['심야수당(H)',c.Q,c.Q*c.W*0.5],['만근수당',null,c.man],['',null,c.cash],['기숙사비',null,c.dormP],[c.s.xl||'',null,c.xa]];
  const D=[['기숙사비',c.D.rent],['전기세/수신료',c.D.elec],['가스비',c.D.gas],[c.D.water?'수도세':'',c.D.water],['지각/조퇴(H)',c.late],['선지급',c.adv],[c.s.o1l||(+c.s.o1a?'기타공제':''),+c.s.o1a||0],['',0],['소득세/지방소득세',c.tax]];return{L,D}}
const smDs=p=>{const d=smPay();return p?`${d.slice(0,4)}년${d.slice(5,7)}월${d.slice(8,10)}일`:`${d.slice(0,4)} 년 ${d.slice(5,7)} 월 ${d.slice(8,10)} 일`};
function smSlipHtml(c){const{L,D}=smRows(c),z=v=>v?slN(Math.round(v)):'';return`<div class="sws-slip"><table class="sws-t"><colgroup>${'<col>'.repeat(13)}</colgroup>
  <tr><td colspan="9" rowspan="4" class="title">급 여 지 급 명 세 서</td><td class="k">근무지</td><td colspan="3">㈜석문</td></tr><tr><td class="k">부서명</td><td colspan="3">${esc(c.b.emp.dept||'입출하')}</td></tr><tr><td class="k">성명</td><td colspan="3">${esc(c.p.nm)}</td></tr><tr><td class="k">기본시급</td><td colspan="3">${slN(c.W)}</td></tr>
  <tr><td colspan="9" class="ym">${sm.ym.slice(0,4)} 년  ${sm.ym.slice(5)}월</td><td class="k">급여지급일</td><td colspan="3">${smDs(1)}</td></tr><tr><td colspan="13" class="sec">1. 실 지급액</td></tr>
  <tr><td colspan="3">지급합계</td><td colspan="3">공제합계</td><td colspan="3" class="k">실 수령액</td><td colspan="4" class="nb"></td></tr><tr><td colspan="3">${slN(c.pay)}</td><td colspan="3">${slN(Math.round(c.ded))}</td><td colspan="3" class="k">${slN(c.net)}</td><td colspan="4" class="nb"></td></tr>
  <tr><td colspan="13" class="sec">2. 지급내역</td></tr><tr><td colspan="6" class="k">지급항목</td><td colspan="7" class="k">공제항목</td></tr>
  ${L.map((x,i)=>`<tr class="it">${i<5?`<td colspan="2">${esc(x[0])}</td><td colspan="2">${(+x[1]).toFixed(1)}</td><td colspan="2">${slN(Math.round(x[2]))}</td>`:`<td colspan="2">${esc(x[0])}</td><td colspan="4">${z(x[2])}</td>`}<td colspan="2">${esc(D[i][0])}</td>${i===4?`<td colspan="2" class="yel">${c.M.toFixed(1)}</td><td colspan="3" class="yel">${slN(Math.round(c.late))}</td>`:`<td colspan="5">${z(D[i][1])}</td>`}</tr>`).join('')}
  </table>${smStrip(c)}<div class="sws-foot"><div><b>노고에 대단히 감사드립니다.</b><br>${smDs()}</div><img src="erp-sign-logo-zion.png" alt=""></div></div>`}
function smStripData(c){const last=smLast(sm.ym),D=[];for(let d=1;d<=31;d++){if(d>last){D.push(null);continue}const x=c.b.days[d],k=x.w===6&&!SM_HOL.has(smYmd(sm.ym,d))?'sat':x.off?'sun':'',code=x.w===6?'':x.w===0?(x.wk?'주휴':''):x.cut?(c.p.att?.days[d]?.code==='결근'?'결근':'무급'):({in:'주',lv:'유급',hol:'유급',out:c.p.att?.days[d]?.code||''})[x.st]||''; // 원래 명세서 근무표처럼 뺀 날 = 무급, 못 받은 주휴 = 빈칸
    D.push({d,w:'일월화수목금토'[x.w],k,r:[code,...[0,1,2,3].map(i=>x.v[i]||''),x.late||'','']})}return D}
const SM_SL=['출근','잔업','특근','특근잔업','야간','지각,조퇴 외','기타'];
function smStrip(c,D=smStripData(c)){const td=f=>D.map(x=>x?`<td class="${x.k}">${esc(String(f(x)))}</td>`:'<td class="no"></td>').join('');return`<table class="sws-days"><colgroup><col class="lb">${'<col>'.repeat(31)}</colgroup><tr class="hd"><th>요일</th>${td(x=>x.w)}</tr><tr class="hd"><th>날짜</th>${td(x=>x.d)}</tr>${SM_SL.map((l,i)=>`<tr><th>${l}</th>${td(x=>x.r[i])}</tr>`).join('')}</table>`}
function smStripPng(c,D=smStripData(c)){const k=3,Wd=930*k,lw=70*k,cw=(Wd-lw)/31,rh=19*k,Hd=rh*9,cv=document.createElement('canvas');cv.width=Wd;cv.height=Hd;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,Wd,Hd);g.textAlign='center';g.textBaseline='middle';
  ['요일','날짜',...SM_SL].forEach((l,r)=>{g.fillStyle=r<2?'#ccecff':'#fff';g.fillRect(0,r*rh,lw,rh);g.fillStyle='#000';g.font=`${9*k}px "Malgun Gothic",sans-serif`;g.fillText(l,lw/2,r*rh+rh/2);
    D.forEach((x,i)=>{const X=lw+i*cw;if(!x){g.fillStyle='#f1f5f9';g.fillRect(X,r*rh,cw,rh);return}if(x.k){g.fillStyle=x.k==='sat'?'#dce6f1':'#fce4d6';g.fillRect(X,r*rh,cw,rh)}const t=String(r===0?x.w:r===1?x.d:x.r[r-2]);if(!t)return;g.fillStyle=x.k==='sun'&&r<3?'#e00':'#000';g.font=`${r<2?'bold ':''}${8.5*k}px "Malgun Gothic",sans-serif`;g.fillText(t,X+cw/2,r*rh+rh/2)})});
  g.strokeStyle='#777';for(let r=0;r<=9;r++){g.beginPath();g.moveTo(0,r*rh);g.lineTo(Wd,r*rh);g.stroke()}for(let i=0;i<=32;i++){const X=i?lw+(i-1)*cw:0.5;g.beginPath();g.moveTo(X,0);g.lineTo(X,Hd);g.stroke()}return cv.toDataURL('image/png')}
/* 엑셀: 원래 파일처럼 「청구내역(생산직)」 + 「명세표」, 명세표는 청구내역을 가리키는 같은 수식 */
async function smExcel(){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');const all=sm.M.people.map(smSlip),L=all.filter(c=>!smWho||c.p.k===smWho||!all.some(x=>x.p.k===smWho)),wb=new ExcelJS.Workbook(),B=wb.addWorksheet('청구내역(생산직)',{views:[{state:'frozen',xSplit:3,ySplit:7}]}),ws=wb.addWorksheet('명세표',{views:[{showGridLines:false}]}),S="'청구내역(생산직)'!",M=+sm.ym.slice(5);
  const F=(sz=10,b=false)=>({name:'맑은 고딕',size:sz,bold:b}),T={style:'thin'},BX={left:T,right:T,top:T,bottom:T},CEN={horizontal:'center',vertical:'middle',wrapText:true},MON='#,##0',YEL={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF00'}},HD={type:'pattern',pattern:'solid',fgColor:{argb:'FFFFFF99'}},f=(x,r)=>({formula:x,result:r});
  B.getCell('A3').value=`${M} 월 도급내역서`;B.getCell('A3').font=F(14,true);
  const H={A:'No',B:'부서명',C:'성명',D:'구별',E:'입사일',F:'퇴사일',G:'시급',I:'평일\n근로시간',J:'결근\n무휴',L:'년차',M:'지각\n조퇴',N:'연장\n조.식근',O:'휴일\n근로',P:'휴일\n연장수당',Q:'심야\n수당',T:'기본급',V:'지각공제',W:'연장/식근\n조출수당',X:'휴일\n근로수당',Y:'휴일연장\n수당',Z:'심야수당',AC:'만근수당',AD:'만근 현금',AE:'기숙사비',AF:'직접비계'};
  Object.entries(H).forEach(([c,t])=>{const x=B.getCell(c+7);x.value=t;x.font=F(9,true);x.alignment=CEN;x.border=BX;x.fill=HD});B.getRow(7).height=30;['H','K','R','S','U','AA','AB'].forEach(c=>B.getColumn(c).hidden=true);
  let logo=null;try{logo=wb.addImage({buffer:await(await fetch('erp-sign-logo-zion.png')).arrayBuffer(),extension:'png'})}catch(e){}
  B.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};ws.pageSetup={paperSize:9,orientation:'landscape',scale:88,horizontalCentered:true,margins:{left:.4,right:.4,top:.3,bottom:.2,header:.1,footer:.1},printArea:`A1:M${L.length*34}`};ws.columns=Array.from({length:13},(_,k)=>({width:k===9?10:9}));
  const yy=d=>d?`${d.slice(2,4)}.${d.slice(5,7)}.${d.slice(8,10)}`:null;let r0=1;
  L.forEach((c,i)=>{const q=8+i,W=c.W,put=(a,v,fmt)=>{const x=B.getCell(a+q);x.value=v;x.font=F(9);x.alignment={horizontal:'center',vertical:'middle'};if(fmt)x.numFmt=fmt};Object.keys(H).forEach(a=>B.getCell(a+q).border=BX);
    put('A',i+1);put('B',c.b.emp.dept||'입출하');put('C',c.p.nm);put('D',c.b.emp.e?.gender||'남');put('E',yy(c.b.emp.hire));put('F',yy(c.b.emp.retire));put('G',W,MON);put('I',f(`${c.I/8}*8`,c.I),'0');put('J',c.b.lost.length||null);put('M',c.M||null);[['N',c.N],['O',c.O],['P',c.P],['Q',c.Q]].forEach(([a,v])=>put(a,v||null,'0.0'));
    put('T',f(`G${q}*I${q}`,W*c.I),MON);put('V',f(`G${q}*-M${q}`,-W*c.M||0),MON);put('W',f(`G${q}*N${q}*1.5`,W*c.N*1.5),MON);put('X',f(`G${q}*O${q}*1.5`,W*c.O*1.5),MON);put('Y',f(`G${q}*P${q}*2`,W*c.P*2),MON);put('Z',f(`G${q}*Q${q}*0.5`,W*c.Q*0.5),MON);
    put('AC',c.man===W*8?f(`${W}*8`,c.man):c.man||null,MON);put('AD',c.cash||null,MON);put('AE',!c.dormP?null:smHas(c.s.dp)?c.dormP:f(`INT(100000/${c.b.F}*I${q})`,c.dormP),MON);put('AF',f(`ROUND(SUM(T${q}:AE${q}),-1)`,Math.round((W*(c.I-c.M+c.N*1.5+c.O*1.5+c.P*2+c.Q*0.5)+c.man+c.cash+c.dormP)/10)*10),MON);
    const r=k=>r0+k-1,A=(col,k)=>col+r(k),mg=(a,k1,b,k2)=>ws.mergeCells(`${a}${r(k1)}:${b}${r(k2??k1)}`),P=(col,k,v,o={})=>{const x=ws.getCell(A(col,k));x.value=v??null;x.font=o.font||F();x.alignment={horizontal:'center',vertical:'middle',shrinkToFit:!!o.sh};if(o.fmt)x.numFmt=o.fmt;return x},cols='ABCDEFGHIJKLM'.split(''),box=(k1,k2,n=13,fr=0)=>{for(let k=k1;k<=k2;k++)for(let z=fr;z<n;z++)ws.getCell(A(cols[z],k)).border=BX},{D}=smRows(c);
    for(let k=1;k<=34;k++)ws.getRow(r(k)).height=k===1?8:16.5;
    mg('A',2,'I',5);P('A',2,'급 여 지 급 명 세 서',{font:F(24,true)});box(2,6);[['근무지','㈜석문'],['부서명',f(S+'B'+q,c.b.emp.dept||'입출하')],['성명',f(S+'C'+q,c.p.nm)],['기본시급',f(S+'G'+q,W)],['급여지급일',smDs(1)]].forEach(([a,b],z)=>{P('J',2+z,a,{font:F(10,true),sh:1});mg('K',2+z,'M');P('K',2+z,b,{fmt:MON})});
    mg('A',6,'I');P('A',6,`${sm.ym.slice(0,4)} 년  ${sm.ym.slice(5)}월`,{font:F(12,true)});P('A',7,'1. 실 지급액',{font:F(10,true)}).alignment={horizontal:'left'};
    [['A','C'],['D','F'],['G','I']].forEach(([a,b])=>{mg(a,8,b);mg(a,9,b)});P('A',8,'지급합계');P('D',8,'공제합계');P('G',8,'실 수령액',{font:F(10,true)});box(8,9,9);
    P('A',9,f(`ROUNDDOWN(SUM(${A('E',12)}:${A('F',16)},${A('C',17)},${A('C',18)},${A('C',19)},${A('C',20)}),-1)`,c.pay),{fmt:MON});P('D',9,f(`SUM(${A('I',12)}:${A('L',15)},${A('K',16)},${A('I',17)},${A('I',18)}:${A('L',18)},${A('I',20)}:${A('L',20)},${A('I',19)})`,c.ded),{fmt:MON});P('G',9,f(`ROUNDDOWN(SUM(${A('A',9)}-${A('D',9)}),-1)`,c.net),{fmt:MON,font:F(10,true)});
    P('A',10,'2. 지급내역',{font:F(10,true)}).alignment={horizontal:'left'};mg('A',11,'F');mg('G',11,'M');P('A',11,'지급항목',{font:F(10,true)});P('G',11,'공제항목',{font:F(10,true)});
    [['기본급(H)','I','',c.I,1],['연장수당(H)','N','*1.5',c.N,1.5],['특근수당(H)','O','*1.5',c.O,1.5],['특근연장 수당(H)','P','*2',c.P,2],['심야수당(H)','Q','*0.5',c.Q,.5]].forEach(([l,b,m,v,x],z)=>{const k=12+z;mg('A',k,'B');mg('C',k,'D');mg('E',k,'F');P('A',k,l,{sh:1});P('C',k,f(S+b+q,v),{fmt:'0.0'});P('E',k,f(`${A('C',k)}*${A('K',5)}${m}`,v*W*x),{fmt:MON})});
    [['만근수당',f(S+'AC'+q,c.man)],['',c.cash?f(S+'AD'+q,c.cash):null],['기숙사비',f(S+'AE'+q,c.dormP)],[c.s.xl||null,c.xa||null]].forEach(([l,v],z)=>{const k=17+z;mg('A',k,'B');mg('C',k,'F');P('A',k,l,{sh:1});P('C',k,v,{fmt:MON})});
    D.forEach(([l,v],z)=>{const k=12+z;mg('G',k,'H');P('G',k,l,{sh:1});if(z===4){mg('I',k,'J');mg('K',k,'M');P('I',k,f(S+'M'+q,c.M),{fmt:'0.0'});P('K',k,f(`${A('I',k)}*${A('K',5)}`,c.late),{fmt:MON})}else{mg('I',k,'M');P('I',k,z===8?f(`ROUND(${A('A',9)}*0.033,-1)`,c.tax):z<3&&v&&c.sh?.n>1&&!c.sh.pp?f(`${+(v*c.sh.n).toFixed(2)}/${c.sh.n}`,v):v||null,{fmt:MON})}});box(11,20);['I','J','K','L','M'].forEach(z=>ws.getCell(A(z,16)).fill=YEL);
    try{const id=wb.addImage({base64:smStripPng(c),extension:'png'});ws.addImage(id,{tl:{col:0,row:r(21)-1+.2},br:{col:13,row:r(30)-1}})}catch(e){}
    mg('D',31,'H');P('D',31,'노고에 대단히 감사드립니다.',{font:F(11,true)});mg('D',32,'H');P('D',32,smDs());if(logo!=null)ws.addImage(logo,{tl:{col:8.6,row:r(31)-1},ext:{width:70,height:68}});
    if(i<L.length-1)ws.getRow(r(34)).addPageBreak();r0+=34});
  wb.views=[{activeTab:1}];smDown(await wb.xlsx.writeBuffer(),`석문 (주) ${M}월 급여명세서${sm.p.cash?'-현금지급 포함':''}${L.length<all.length?'_'+L[0].p.nm:''}.xlsx`)}
/* ---------- 저장 ---------- */
const smB64=buf=>{const u=new Uint8Array(buf);let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(s)},smUnB64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)).buffer;
function smSaveMsg(t,k){const m=$('smSaveMsg');m.textContent=t||'';m.className=k||''}
async function smList(first){try{const{data,error}=await sb.from('erp_pay_months').select('ym,saved_by,saved_at').eq('site',SM_CO).order('ym',{ascending:false});if(error)throw error;sm.saved=data||[]}catch(e){sm.saved=[];smSaveMsg('저장 목록을 못 불러왔습니다: '+(e.message||e),'bad')}
  if(first&&!sm.M&&sm.saved.length)await smOpen(sm.saved[0].ym);else smUi();if(first)smGcuTry()}
async function smFetch(ym){const{data,error}=await sb.from('erp_pay_months').select('data').eq('site',SM_CO).eq('ym',ym).maybeSingle();if(error)throw error;return data?.data||null}
async function smPrev(ym){sm.prevLv={};const q=gbPrevYm(ym);if(!sm.saved?.some(x=>x.ym===q))return;try{sm.prevLv=(await smFetch(q))?.lv||{}}catch(e){console.warn('석문 지난달',e)}}
async function smOpen(ym){smMsg('불러오는 중…');try{const D=await smFetch(ym);if(!D?.file)throw new Error('저장본이 비어 있습니다.');const buf=smUnB64(D.file.b64),M=await smParse(buf,D.file.name);M.ym=ym;Object.assign(sm,{ym,buf,M,fname:D.file.name,g:D.g||null,gname:D.gname||'',p:{...smNewP(),...(D.p||{})}});await smPrev(ym);smMsg('')}catch(e){smMsg('불러오지 못했습니다: '+(e.message||e),true)}smUi()}
function smTouch(){clearTimeout(smTimer);smSaveMsg('저장 중…');smTimer=setTimeout(smSave,1200)}
async function smSave(){clearTimeout(smTimer);if(!sm.M)return;try{const lv={};sm.M.people.forEach(p=>{const b=smBase(p);lv[p.k]=b.lost});
  const{error}=await sb.from('erp_pay_months').upsert({site:SM_CO,ym:sm.ym,data:{v:1,file:{name:sm.fname,b64:smB64(sm.buf)},g:sm.g,gname:sm.gname,p:sm.p,lv},saved_by:myAccount?.name||null,saved_at:new Date().toISOString()},{onConflict:'site,ym'});if(error)throw error;await smList();smSaveMsg(`✓ ${+sm.ym.slice(5)}월 자동 저장됨 ${autoHm()}`,'ok')}catch(e){smSaveMsg('저장 못 함: '+(e.message||e),'bad')}}
/* ---------- 파일 넣기 ---------- */
async function smPutFile(f){if(!f)return;smMsg('업체 파일을 읽는 중…');try{const buf=await f.arrayBuffer(),M=await smParse(buf,f.name);if(smTimer&&sm.M&&sm.ym!==M.ym){await smSave()}
    if(sm.ym!==M.ym){let D=null;if(sm.saved?.some(x=>x.ym===M.ym))D=await smFetch(M.ym);sm.p={...smNewP(),...(D?.p||{})};if(D?.g){sm.g=D.g;sm.gname=D.gname||''}}
    Object.assign(sm,{ym:M.ym,buf,M,fname:f.name});await smPrev(M.ym);smMsg('');smUi();smTouch()}catch(e){smMsg(e.message||String(e),true)}}
async function smPutG(files,shared){files=[...(files||[])];if(!files.length)return;if(!shared)smMsg('가치업 기록을 읽는 중…');try{const g=await smParseG(files);if(!Object.keys(g).length){if(shared)return;throw new Error('넣은 가치업 파일에 석문(삼일) 사람이 없습니다. 시트 이름이 「석문_이름」인 파일을 넣어 주세요.')}
    const m={...(sm.g||{})};Object.entries(g).forEach(([k,v])=>m[k]={...(m[k]||{}),...v});sm.g=m;sm.gname=files.map(f=>f.name).join(', ');smMsg('');smUi();if(sm.M)smTouch()}catch(e){smMsg(e.message||String(e),true)}}
// 다른 급여 화면에서 넣은 가치업에 석문 사람이 있으면 같이 씀 (석문에서 넣은 파일은 다른 화면으로 안 보냄)
async function smGcuTry(){try{await gcuLoad();if(sm.g||!GCU.files||smGcuVer===GCU.ver)return;smGcuVer=GCU.ver;await smPutG(GCU.files,true)}catch(e){console.warn('석문 가치업 같이 쓰기',e)}}
$('smFileB').onchange=e=>{smPutFile(e.target.files[0]);e.target.value=''};$('smFileG').onchange=e=>{smPutG(e.target.files);e.target.value=''};
[['smDropB',f=>smPutFile(f[0])],['smDropG',f=>smPutG(f)]].forEach(([id,fn])=>{const el=$(id);el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('over')});el.addEventListener('dragleave',()=>el.classList.remove('over'));el.addEventListener('drop',e=>{e.preventDefault();el.classList.remove('over');fn([...e.dataTransfer.files])})});
['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(smIsTab()&&e.dataTransfer?.types?.includes('Files'))e.preventDefault()}));
$('smSaved').onchange=async e=>{const ym=e.target.value;if(!ym||ym===sm.ym)return;if(sm.M&&smTimer)await smSave();smOpen(ym)};
$('smView').addEventListener('change',e=>{const t=e.target;if(!sm.M)return;
  if(t.dataset.smpair!=null)sm.p.pair[t.dataset.smpair]=t.value;else if(t.id==='smGrace')sm.p.grace=+t.value;else if(t.id==='smPay')sm.p.pay=t.value;else if(t.id==='smCash')sm.p.cash=t.checked;else if(t.id==='smWho'){smWho=t.value;smUi();return}
  else if(t.classList.contains('sm-in')){const s=sm.p.s[t.dataset.n]=sm.p.s[t.dataset.n]||{},k=t.dataset.k,raw=t.value.trim(),v=raw.replace(/,/g,'');if(!raw)delete s[k];else if(/l$/.test(k))s[k]=raw;else if(isFinite(+v))s[k]=+v;else{alert('숫자로 넣어 주세요.');smUi();return}}
  else return;smUi();smTouch()});
$('smView').addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||!sm.M)return;
  if(t.dataset.smtab){smTab=t.dataset.smtab;smUi();return}
  if(t.dataset.smpick){if(t.dataset.v==='g')sm.p.pick[t.dataset.smpick]='g';else delete sm.p.pick[t.dataset.smpick];smUi();smTouch();return}
  if(t.id==='smYellow'){t.disabled=true;try{const R=smCompare();smDown(await smYellow(sm.buf,R.marks),sm.fname)}catch(er){alert('파일을 만들지 못했습니다: '+(er.message||er))}finally{t.disabled=false}return}
  if(t.id==='smXlsx'){t.disabled=true;try{await smExcel()}catch(er){alert('엑셀을 만들지 못했습니다: '+(er.message||er))}finally{t.disabled=false}return}
  if(t.id==='smPrint')slipPrint($('smWrap'),`석문 ${sm.ym.slice(5)}월 급여명세서${slipWho($('smWho'))}`)});
/* ===================== v253: 급여 · 충주(=에쓰비씨리니어) =====================
   ① 업체가 보낸 근태 스캔 PDF(「출퇴근결과 조회」, 한 장=한 사람) ② 가치업 ③ 지난달 도급비(.xlsb) → 날마다 비교 → 지난달 파일 모양 그대로 이번 달 도급비
   시간 규칙은 26.6~11월 도급비 파일에서 확인: 주간 08:30~17:30 · 야간 20:30~05:30, 잔업 1시간 단위, 저녁 식사 30분 뺌(20:30 퇴근=2.5), 지각은 1시간 올림으로 잔업에서 먼저 뺌, 조퇴는 30분 단위
   저장 = erp_pay_months site '충주' (DB 변경 없음). 다른 회사 급여 화면은 건드리지 않음 */
const CJ_CO='충주',CJ_F=['잔업','특근','특잔','야간','지각조퇴'],CJ_LV={y:'유급(연차)',h:'유급(휴가)',n:'무급'},CJ_W='일월화수목금토';
const cjNewP=()=>({page:{},pair:{},pick:{},late:{},man:{},lv:{},hol:null,s:{},add:[],out:{},bd:'',sl:{},slPay:'',slW:''});
let cj={ym:'',T:null,buf:null,fname:'',pdf:null,g:null,gname:'',p:cjNewP(),ids:{},saved:null},cjWho='',cjAll=false,cjTimer=null,cjGcuVer=-1,cjGFiles=null,cjBusy=false;
const cjIsTab=()=>currentTab==='충주급여',cjKey=swNorm;
function cjMsg(t,bad){const m=$('cjMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad);show(m,!!t)}
const cjDate=v=>{const m=String(v??'').trim().match(/^(20)?(\d\d)[.\-/](\d{1,2})[.\-/](\d{1,2})\.?$/);return m?`20${m[2]}-${smP2(+m[3])}-${smP2(+m[4])}`:swToYmd(v)||''};
const cjNextYm=ym=>{const Y=+ym.slice(0,4),M=+ym.slice(5);return M===12?`${Y+1}-01`:`${Y}-${smP2(M+1)}`};
/* ---------- ③ 지난달 도급비 읽기 ---------- */
const CJ_ATT=/^근태표\d?\.?$/;
async function cjParseT(buf,fname){await pyLib();const u=new Uint8Array(buf),wb=await smBook(u),hid=n=>!!wb.Workbook?.Sheets?.[wb.SheetNames.indexOf(n)]?.Hidden,bill=wb.SheetNames.find(n=>n.trim()==='청구내역서');
  const isAtt=n=>{const w=wb.Sheets[n];return CJ_ATT.test(n)&&w&&String(smV(w,6,6)).trim()==='출근'&&smV(w,5,7)===1};
  const att=wb.SheetNames.filter(n=>isAtt(n)&&!hid(n)),spare=wb.SheetNames.filter(n=>isAtt(n)&&hid(n)&&/\.$/.test(n));
  if(!bill||!att.length)throw new Error('충주 도급비 파일이 아닌 것 같습니다. 「근태표」와 「청구내역서」 시트가 있는 지난달 도급비를 넣어 주세요.');
  // 몇 월 파일인지: 표지의 청구 날짜 앞 달, 없으면 파일 이름
  let ym='';for(const n of wb.SheetNames)if(/^표지/.test(n)&&!ym)for(const[k,c]of Object.entries(wb.Sheets[n]))if(k[0]!=='!'){const m=String(c.v??'').match(/(20\d\d)\s*년\s*(\d{1,2})월\s*\d{1,2}일/);if(m){ym=gbPrevYm(`${m[1]}-${smP2(+m[2])}`);break}}
  const fm=fname.match(/(20\d\d)\s*년\s*(\d{1,2})\s*월/);if(fm)ym=`${fm[1]}-${smP2(+fm[2])}`;if(!ym)throw new Error('몇 월 도급비인지 못 찾았습니다. 파일 이름에 「2026년 11월」처럼 넣어 주세요.');
  const b=wb.Sheets[bill],people=[],R=XLSX.utils.decode_range(b['!ref']);let r=0;while(r<30&&String(smV(b,r,2)).trim()!=='성명')r++;if(r===30)throw new Error('청구내역서에서 「성명」 칸을 못 찾았습니다.');const r0=r+1;let r1=r0;while(r1<=R.e.r&&!/소\s*계/.test(String(smV(b,r1,0))))r1++;
  for(let i=r0;i<r1;i++){const nm=smName(smV(b,i,2));if(!nm)continue;people.push({k:cjKey(nm),nm,dept:String(smV(b,i,1)).trim(),sex:String(smV(b,i,3)).trim(),hire:cjDate(smV(b,i,4)),retire:cjDate(smV(b,i,5)),wage:smN(smV(b,i,6)),pos:smN(smV(b,i,7)),dorm:smN(smV(b,i,30)),base:smN(smV(b,i,8)),codes:{},v:{}})}
  // 지난달 근태표: 다음 달 첫 주 주휴를 정할 때 지난달 무급 날이 필요함
  for(const n of att)for(let s=0;s<10;s++){const w=wb.Sheets[n],p=people.find(x=>x.k===cjKey(smName(smV(w,6+s*8,1))));if(!p)continue;for(let d=1;d<=31;d++){const c=String(smV(w,6+s*8,6+d)).trim(),v=[1,2,3,4,5].map(i=>smN(smV(w,6+s*8+i,6+d)));if(c)p.codes[d]=c;if(v.some(Boolean))p.v[d]=v}}
  // 퇴직금 줄
  let q0=r1;while(q0<=R.e.r&&String(smV(b,q0,2)).trim()!=='성명')q0++;q0++;let q1=q0;while(q1<=R.e.r&&!/소\s*계/.test(String(smV(b,q1,0))))q1++;if(q1>R.e.r)q0=q1=0;
  const gone=[];for(let i=q0;i<q1;i++){const n=smName(smV(b,i,2));if(n)gone.push(n)}
  if(!people.length)throw new Error('청구내역서에서 사람을 못 찾았습니다.');return{ym,bill,att,spare,people,r0,r1,q0,q1,gone:wb.SheetNames.filter(n=>gone.includes(smName(n))&&!hid(n)),bin:!!wb.vbaraw||/\.xlsb$/i.test(fname),covers:wb.SheetNames.filter(n=>/^표지/.test(n)&&!hid(n))}}
/* ---------- ① 근태 PDF 읽기 ----------
   300dpi 기준 칸 자리. 표에 세로선이 없어 글자 칸을 가로 자리로 자르고, 세로는 날짜 칸 글자 줄에 맞춤(스캔이 조금 기울어도 칸마다 따로 맞춤) */
const CJ_B={d:[80,335],n:[385,580],id:[625,895],i:[1365,1800],o:[1895,2335]};
function cjBand(im,[a,b]){const{w,h,d}=im,row=new Int32Array(h);for(let y=0;y<h;y++){let c=0;const o=y*w;for(let x=a;x<b;x++)if(d[o+x]<150)c++;row[y]=c}
  let rule=0;for(let y=1;y<h*0.35;y++)if(Math.max(row[y-1],row[y],row[y+1])>(b-a)*0.8)rule=y;const L=[];let s=-1,e=-1;
  for(let y=rule+14;y<h*0.93;y++){if(row[y]>0){if(s<0)s=y;e=y}else if(s>=0&&y-e>3){if(e-s>=14&&e-s<=60)L.push((s+e)/2);s=-1}}return{rule,L}}
function cjCut(im,[a,b],ys,H=44,pitch=66,sc=1){const cv=document.createElement('canvas');cv.width=b-a+40;cv.height=ys.length*pitch+20;const cx=cv.getContext('2d'),id=cx.createImageData(cv.width,cv.height);id.data.fill(255);
  ys.forEach((yc,i)=>{if(yc==null)return;const y0=Math.round(yc-H/2);for(let y=0;y<H;y++)for(let x=a;x<b;x++){const v=im.d[(y0+y)*im.w+x];if(v===undefined)continue;const o=((10+i*pitch+11+y)*cv.width+x-a+20)*4;id.data[o]=id.data[o+1]=id.data[o+2]=v}});cx.putImageData(id,0,0);if(sc===1)return cv;const c2=document.createElement('canvas');c2.width=cv.width*sc;c2.height=cv.height*sc;const x2=c2.getContext('2d');x2.imageSmoothingQuality='high';x2.drawImage(cv,0,0,c2.width,c2.height);return c2}
async function cjLines(im,bd,ys,wk){const out=ys.map(()=>'');if(!ys.some(y=>y!=null))return out;const{data}=await wk.recognize(cjCut(im,bd,ys));
  (data.lines||[]).forEach(l=>{const i=Math.floor(((l.bbox.y0+l.bbox.y1)/2-10)/66);if(i>=0&&i<out.length)out[i]+=(out[i]?' ':'')+String(l.text||'').trim()});return out}
const cjT=(s,ymd,same)=>{const m=String(s||'').replace(/[^\d]/g,'').match(/^20(\d\d)(\d\d)(\d\d)([0-2]\d)([0-5]\d)00$/);if(!m||+m[4]>23)return null;const x=`20${m[1]}-${m[2]}-${m[3]}`,df=Math.round((Date.parse(x)-Date.parse(ymd))/864e5);return df===0||(df===1&&!same)?df*1440+ +m[4]*60+ +m[5]:null};
async function cjPage(im,num,kor){const D=cjBand(im,CJ_B.d),I=cjBand(im,CJ_B.i),O=cjBand(im,CJ_B.o);if(!D.rule||!D.L.length)return{bad:'「출퇴근결과 조회」 표를 못 찾았습니다.'};
  const near=B=>D.L.map(y=>{const e=y+(B.rule||D.rule)-D.rule,n=B.L.filter(v=>Math.abs(v-e)<=24).sort((a,b)=>Math.abs(a-e)-Math.abs(b-e))[0];return n??null}),yi=near(I),yo=near(O);
  const dt=await cjLines(im,CJ_B.d,D.L,num),ti=await cjLines(im,CJ_B.i,yi,num),to=await cjLines(im,CJ_B.o,yo,num),ids=await cjLines(im,CJ_B.id,D.L,num),nms=await cjLines(im,CJ_B.n,D.L.slice(0,5),kor);
  const top=a=>{const c={};a.filter(Boolean).forEach(x=>c[x]=(c[x]||0)+1);return Object.entries(c).sort((x,y)=>y[1]-x[1])[0]?.[0]||''};
  const id=top(ids.map(s=>s.replace(/\D/g,''))),name=top(nms.map(s=>s.replace(/[^가-힣0-9]/g,'').replace(/\d+$/,'')));
  // 줄 날짜: 근무일자 칸 → 안 읽히면 다시 읽기 → 같은 줄 출근시각에 찍힌 날짜 → 앞뒤 줄 사이가 딱 맞을 때만 채움
  const dOf=s=>{const m=String(s||'').replace(/\D/g,'').match(/^(20\d\d)(0[1-9]|1[0-2])([0-3]\d)/);return m?`${m[1]}-${m[2]}-${m[3]}`:''},ds=dt.map(s=>s.replace(/\D/g,'').length===8?dOf(s):''),ym=top(ds.map(x=>x.slice(0,7)));if(!ym)return{bad:'날짜를 읽지 못했습니다. 스캔이 흐릴 수 있어요.'};
  const last=smLast(ym),day=x=>x&&x.startsWith(ym)&&+x.slice(8)>=1&&+x.slice(8)<=last?+x.slice(8):0,dd=[];
  for(let i=0;i<ds.length;i++){let v=day(ds[i]);for(const sc of[.7,1.5]){if(v)break;const{data}=await num.recognize(cjCut(im,CJ_B.d,[D.L[i]],48,70,sc)),t=String(data.text||'').replace(/\D/g,'');if(t.length===8)v=day(dOf(t))}dd.push(v||day(dOf(ti[i])))}
  // 날짜는 아래로 갈수록 커져야 함 → 가장 길게 이어지는 줄만 믿고, 벗어난 줄(잘못 읽은 날짜)은 지움
  const ln=[],bk=[];let bi=-1;dd.forEach((v,i)=>{ln[i]=0;bk[i]=-1;if(!v||v<i+1)return;ln[i]=1;for(let k=0;k<i;k++)if(ln[k]&&dd[k]<v&&v-dd[k]>=i-k&&ln[k]+1>ln[i]){ln[i]=ln[k]+1;bk[i]=k}if(bi<0||ln[i]>ln[bi])bi=i});const ok=new Set();for(let k=bi;k>=0;k=bk[k])ok.add(k);dd.forEach((v,i)=>{if(!ok.has(i))dd[i]=0});
  for(let i=0;i<dd.length;i++){if(dd[i])continue;let j=i;while(j<dd.length&&!dd[j])j++;const a=i?dd[i-1]:0,b=j<dd.length?dd[j]:last+1;if(b-a===j-i+1)for(let k=i;k<j;k++)dd[k]=a+k-i+1;i=j}
  const ink=(y,[a,b],h)=>{let c=0,n=0;for(let q=Math.round(y-h);q<=y+h;q++){const c0=c;for(let x=a;x<b;x++)if(im.c[q*im.w+x])c++;if(c>c0)n++}return h>9&&n<=16?0:c},rows={},miss=new Set(dd.filter(Boolean)).size===last?0:dd.filter(v=>!v).length; // 끝까지 날짜를 모르는 줄은 화면에 알림
  for(let i=0;i<dd.length;i++){const d=dd[i];if(!d)continue;const ymd=smYmd(ym,d),rd=async(txt,y,bd,same)=>{if(y==null)return{t:null};let t=cjT(txt,ymd,same);if(t==null)for(const[H,sc]of[[44,.7],[50,1],[44,1.5],[38,.8]]){const{data}=await num.recognize(cjCut(im,bd,[y],H,H+22,sc));t=cjT(data.text,ymd,same);if(t!=null)break}return{t,bad:t==null}};
    const a=await rd(ti[i],yi[i],CJ_B.i,1),b=await rd(to[i],yo[i],CJ_B.o),ei=yi[i]??D.L[i]+I.rule-D.rule,eo=yo[i]??D.L[i]+O.rule-D.rule;
    // 색 볼펜: 글자 자리에 색이 있으면 손글씨. 옆 줄 밑줄처럼 납작한 것은 뺌
    const hi=ink(ei,CJ_B.i,a.t==null?20:9)>(a.t==null?120:60),ho=ink(eo,CJ_B.o,b.t==null?20:9)>(b.t==null?120:60),o={i:a.t,o:b.t};
    if((hi&&a.t==null)||(ho&&b.t==null))o.f='hand';else if(a.bad||b.bad)o.f='bad';else if((a.t==null)!==(b.t==null))o.f='one';else if(hi||ho)o.f='mark';else if(a.t!=null&&b.t<=a.t)o.f='one';
    if(o.f){const y0=Math.round(Math.min(ei,eo)-36),W=1050,H=Math.round(Math.abs(ei-eo)+72),cv=document.createElement('canvas');cv.width=W*.55;cv.height=H*.55;cv.getContext('2d').drawImage(im.cv,1355,y0,W,H,0,0,cv.width,cv.height);o.img=cv.toDataURL('image/jpeg',.6)}
    if(o.i!=null||o.o!=null||o.f)rows[d]=o;else rows[d]=0}
  return{id,name,ym,rows,miss}}
async function cjRead(file,onProg){await swpLibs();const doc=await pdfjsLib.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise,num=await Tesseract.createWorker('eng',1,IDR_LIB.tessOpt);await num.setParameters({tessedit_char_whitelist:'0123456789-:',tessedit_pageseg_mode:'6'});
  const kor=await Tesseract.createWorker('kor',1,IDR_LIB.tessOpt);await kor.setParameters({tessedit_pageseg_mode:'6'});const out=[];
  try{for(let pi=1;pi<=doc.numPages;pi++){onProg?.(pi,doc.numPages);const pg=await doc.getPage(pi),v1=pg.getViewport({scale:1}),vp=pg.getViewport({scale:2480/v1.width}),cv=document.createElement('canvas');cv.width=2480;cv.height=Math.round(vp.height);const cx=cv.getContext('2d',{willReadFrequently:true});cx.fillStyle='#fff';cx.fillRect(0,0,cv.width,cv.height);await pg.render({canvasContext:cx,viewport:vp}).promise;
    const w=cv.width,h=cv.height,px=cx.getImageData(0,0,w,h).data,d=new Uint8Array(w*h),c=new Uint8Array(w*h);for(let i=0,j=0;i<w*h;i++,j+=4){const r=px[j],g=px[j+1],b=px[j+2],mx=Math.max(r,g,b),mn=Math.min(r,g,b);if(mx-mn>45){c[i]=1;d[i]=255}else d[i]=(r*299+g*587+b*114)/1000}
    out.push({...await cjPage({d,c,w,h,cv},num,kor),pn:pi})}}finally{await num.terminate();await kor.terminate()}return out}
/* ---------- ② 가치업: 시트 이름 「충주 이름 입사일_전화」. 앞에 충주가 없으면 도급비에 있는 이름과 같을 때만 ---------- */
async function cjParseG(files,names){const g={};for(const f of files){const wb=await smBook(new Uint8Array(await f.arrayBuffer()));
    for(const n of wb.SheetNames){let nm=(n.match(/^\s*충주[\s_]+([^\s_\d]+)/)||[])[1];if(!nm){const a=n.trim().split(/[\s_]/)[0];if(names.has(cjKey(a)))nm=a}if(!nm)continue;const ws=wb.Sheets[n];if(!ws['!ref'])continue;const R=XLSX.utils.decode_range(ws['!ref']),o=g[nm]=g[nm]||{};
      const ser=v=>{if(typeof v==='number')return v;const m=String(v||'').match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?/);return m?Date.UTC(+m[1],m[2]-1,+m[3],+(m[4]||0),+(m[5]||0))/864e5+25569:null};
      for(let r=1;r<=R.e.r;r++){const a=ser(smV(ws,r,0)),i=ser(smV(ws,r,3)),e=ser(smV(ws,r,4));if(a==null||a<40000||i==null||e==null)continue;const d0=Math.floor(a+1e-6),d=new Date((d0-25569)*864e5).toISOString().slice(0,10),min=x=>Math.round(((x<1?x+d0:x)-d0)*1440),I=min(i),E=min(e);if(E<=I)continue;o[d]=o[d]?[Math.min(o[d][0],I),Math.max(o[d][1],E)]:[I,E]}}}
  return g}
/* ---------- 계산 ---------- */
const cjHol=()=>cj.p.hol||[...SM_HOL].filter(d=>d.startsWith(cj.ym)&&smWd(d)%6!==0).map(d=>+d.slice(8)).sort((a,b)=>a-b);
const cjOff=ymd=>smWd(ymd)%6===0||cjHol().includes(+ymd.slice(8));
// [출근분, 퇴근분] → 잔업·특근·특잔·야간·지각조퇴 (시간). 30분 못 채운 퇴근은 버리고, 17:30(야간 05:30) 뒤는 1시간씩만 인정
function cjCalc(ymd,rec,noLate){if(!rec||rec[0]==null||rec[1]==null)return null;const[a,b]=rec;if(a<300||b-a<120||b-a>1000)return null;const nt=a>=960;let e=Math.floor(b/30)*30,s,end,w,ot,ng;
  if(nt){s=1230;end=1770;if(e>end)e=end+Math.floor((e-end)/60)*60;w=e>1500?Math.min(e,end)-s-60:Math.min(e,1440)-s;ot=Math.max(0,e-end);ng=Math.max(0,Math.min(e,1800)-1320-(e>1500?60:Math.max(0,e-1440)))}
  else{s=510;end=1050;if(e>end)e=end+Math.floor((e-end)/60)*60;const x=Math.min(e,end);w=x-s-(x>=810?60:Math.max(0,x-750));ot=e>1110?e-end-30:0;ng=Math.max(0,Math.min(e,1800)-1320)}
  w=Math.max(0,w);const late=a-s,L=late>10&&!noLate?Math.ceil(late/60)*60:0,cut=Math.min(L,ot);ot-=cut;const rem=Math.min(480,L-cut+480-w),h=x=>x/60,off=cjOff(ymd);
  return{v:off?[0,h(480-rem),h(ot),h(ng),0]:[h(ot),0,0,h(ng),h(rem)],nt,late:late>10?late:0,off}}
const cjSame=(x,y)=>!!x===!!y&&(!x||((x.off||x.nt===y.nt)&&x.v.every((q,i)=>Math.abs(q-y.v[i])<.001)));
const cjLab=c=>c?((c.off?'':c.nt?'야 ':'주 ')+(CJ_F.map((f,i)=>c.v[i]?`${f} ${+c.v[i].toFixed(2)}`:'').filter(Boolean).join(' · '))).trim()||'0':'';
const cjEmp=nm=>{const L=employees.filter(e=>siteOf(e)===CJ_CO),n=smNear(nm,[...new Set(L.map(e=>String(e.name||'')))]);return n?L.filter(e=>e.name===n).sort((a,b)=>String(b.hire_date||'').localeCompare(String(a.hire_date||'')))[0]:null};
function cjPeople(all){if(!cj.T||!cj.ym)return[];const ym=cj.ym,first=ym+'-01',same=cj.T.ym===ym,L=cj.T.people.filter(p=>same||!p.retire||p.retire>=first).map(p=>({...p,retire:same?p.retire:''}));
  cj.p.add.forEach(a=>{if(!L.some(p=>p.k===cjKey(a.nm)))L.push({k:cjKey(a.nm),dept:cj.T.people[0].dept,sex:'남',hire:'',retire:'',wage:0,pos:0,dorm:0,codes:{},v:{},...a,isNew:true})});
  L.forEach(p=>{const s=cj.p.s[p.k]||{},e=cjEmp(p.nm),t=e?.termination_date?String(e.termination_date).slice(0,10):'';if(p.isNew&&!p.hire&&e?.hire_date)p.hire=String(e.hire_date).slice(0,10);if(p.isNew&&e?.department&&!p.dept)p.dept=e.department;if(!p.retire&&t.startsWith(ym)&&(!p.hire||t>=p.hire))p.retire=t;['hire','retire'].forEach(k=>{if(s[k]!=null)p[k]=s[k]});['wage','pos','dorm'].forEach(k=>{if(smHas(s[k]))p[k]=+s[k]});
    // 퇴사 다음 날 다시 들어온 사람은 이어서 다닌 것으로 봄(26.8 재입사 파일 확인)
    p.from=p.hire;const old=cj.T.people.find(x=>x.k===p.k&&x.retire);if(old&&p.hire&&smAdd(old.retire,1)===p.hire)p.from=old.hire});
  return all?L:L.filter(p=>!cj.p.out[p.k])}
// PDF 쪽 → 사람: 고른 것 → 전에 짝지은 사번 → 이름 → 사번 끝 4자리(입사 월일)
function cjPages(){const L=cjPeople(true),m=new Map(),used=new Set(),P=(cj.pdf||[]).filter(x=>!x.bad&&x.ym===cj.ym),set=(x,p)=>{m.set(x,p);if(p)used.add(p.k)},open=()=>P.filter(x=>!m.has(x)),free=()=>L.filter(p=>!used.has(p.k));
  open().forEach(x=>{const k=cj.p.page[x.key];if(k!=null)set(x,k==='-'?null:L.find(p=>p.k===k)||null)});open().forEach(x=>{const p=x.id&&free().find(p=>p.k===cj.ids[x.id]);if(p)set(x,p)});
  open().forEach(x=>{const p=free().find(p=>p.k===cjKey(x.name));if(p)set(x,p)});open().forEach(x=>{const n=x.name&&smNear(x.name,free().map(p=>p.nm)),p=n&&free().find(p=>p.nm===n);if(p)set(x,p)});
  open().forEach(x=>{const c=free().filter(p=>p.hire&&/^\d{10}$/.test(x.id)&&x.id.slice(6)===p.hire.slice(5,7)+p.hire.slice(8));if(c.length===1)set(x,c[0])});return{m,P,L}}
function cjGOf(p){const q=cj.p.pair[p.k];return q!==undefined?q:smNear(p.nm,Object.keys(cj.g||{}))}
function cjMonth(p,pages){const ym=cj.ym,last=smLast(ym),pg=[...pages.m].filter(([,q])=>q?.k===p.k).map(([x])=>x),gn=cj.g?cjGOf(p):'',G=gn?cj.g[gn]||{}:{},hasG=Object.keys(G).some(d=>d.startsWith(ym)),days=[],first=[];
  const inn=ymd=>!(p.hire&&ymd<p.hire)&&!(p.retire&&ymd>p.retire);
  for(let d=1;d<=last;d++){const ymd=smYmd(ym,d),key=`${p.k}|${d}`,off=cjOff(ymd),w=smWd(ymd),x={d,ymd,key,off,w,hol:w%6!==0&&off,inn:inn(ymd)};days.push(x);
    const R=pg.map(z=>z.rows[d]).find(Boolean);x.P=R||null;x.G=G[ymd]||null;if(!first.length&&(x.P||x.G))first.push(d);const nl=cj.p.late[key]??(first[0]===d&&p.hire?.startsWith(ym)&&!(x.G&&x.P&&x.G[0]>x.P.i-1)?1:0);
    x.nl=!!nl;x.cP=R&&R.f!=='bad'&&R.f!=='hand'&&R.f!=='one'?cjCalc(ymd,[R.i,R.o],nl):null;x.cG=cjCalc(ymd,x.G,nl);const man=cj.p.man[key];x.man=man||null;x.cM=man?cjCalc(ymd,man,nl):null;
    const odd=!!(R&&(R.f==='bad'||R.f==='hand'||R.f==='one'||(R.i!=null&&!x.cP))),godd=!!(x.G&&!x.cG),pick=cj.p.pick[key];x.pick=pick||'';
    x.diff=pg.length&&hasG?(odd||godd||!cjSame(x.cP,x.cG)):(odd||godd);x.why=!x.diff?'':R?.f==='hand'?'손글씨':R?.f==='bad'?'글자를 못 읽음':odd?'시각이 한쪽만 있음':pg.length&&hasG?(!x.cP?'PDF에 기록 없음':!x.cG?(x.G?'가치업 시각이 이상함':'가치업에 기록 없음'):'시간이 다름'):'시각이 이상함';
    // 고르지 않아도 되는 것: 둘이 같거나, 한쪽 자료만 있거나, 둘 다 시각이 있으면 PDF(지금까지 도급비가 PDF 쪽) · 그 밖은 고를 때까지 빈칸
    let c=null,todo=false;if(pick==='m')c=x.cM,todo=!c;else if(pick==='g')c=x.cG;else if(pick==='p')c=x.cP;else if(pick==='x')c=null;else if(!x.diff)c=x.cP||x.cG;else if(x.cP&&!odd)c=x.cP;else todo=true;
    if(!x.inn&&!c){x.c=null;x.todo=false;if(x.diff&&!pick&&(x.cP||x.cG)){x.todo=true}continue}x.c=c;x.todo=todo;x.late=c?.late||0;
    if(!c&&!todo&&!off&&(pg.length||hasG)){x.abs=true;x.lv=cj.p.lv[key]||'';x.todo=!x.lv}}
  // 주휴: 그 주 월~토에 무급이 있거나 주 중간에 들어왔으면 없음. 지난달 무급은 지난달 도급비에서 봄
  const prev=cj.T.ym===gbPrevYm(ym)?p.codes:{};days.forEach(x=>{if(x.w!==0||!x.inn)return;let ok=true;for(let k=1;k<=6;k++){const q=smAdd(x.ymd,-k);if(p.from&&q<p.from){if(smWd(q)!==6)ok=false;continue}if(q.startsWith(ym)){const y=days[+q.slice(8)-1];if(y.lv==='n'&&y.abs)ok=false}else if(/^(무급|결근|무휴)$/.test(prev[+q.slice(8)]||''))ok=false}x.wk=ok});
  days.forEach(x=>{x.code=!x.inn&&!x.c?(p.retire&&x.ymd===smAdd(p.retire,1)?'퇴사':''):x.w===0?(x.wk?'주휴':''):x.hol?'유급':x.w===6?'':x.c?(x.c.nt?'야':'주'):x.abs?(x.lv==='n'?'무급':x.lv?'유급':''):'';x.v=x.c?x.c.v:[0,0,0,0,0];x.y=x.diff||x.todo});
  const sum=i=>+days.reduce((t,x)=>t+x.v[i],0).toFixed(2),n=f=>days.filter(f).length,nn=n(x=>x.code==='무급'),lw=n(x=>x.w===0&&x.inn&&!x.wk),yc=n(x=>x.abs&&x.lv==='y'),full=(!p.from||p.from<=ym+'-01')&&(!p.retire||p.retire>=smYmd(ym,last)),lost=nn+lw;
  const none=!pg.length&&!hasG,s=cj.p.s[p.k]||{},num=(k,d)=>smHas(s[k])?+s[k]:d,Ia=none?0:full&&lost<=13?209-8*lost:8*n(x=>['주','야','유급','주휴'].includes(x.code)),I=num('I',Ia),man=full&&!nn&&!yc&&!none?p.wage*8:0;
  const o={p,s,pg,gn,hasG,none,days,full,nn,lw,yc,Ia,I,manA:man,M:sum(4),N:sum(0),O:sum(1),P:sum(2),Q:sum(3),U:num('U',man),AD:num('AD',0),L:num('L',yc)};const W=p.wage,H=p.pos;
  o.AF=xr(W*(I-o.M+o.N*1.5+o.O*1.5+o.P*2+o.Q*.5)+o.U+xr(I*H+((o.N+o.O)*1.5+o.P*2+o.Q*.5)*H,-1)+o.AD+p.dorm,-1);o.todo=n(x=>x.todo);const lr=days.filter(x=>x.P||x.G).at(-1)?.d||0;o.tail=!p.retire&&lr&&days.filter(x=>x.d>lr&&x.abs&&!x.lv).length>=3?smYmd(ym,lr):'';return o}
/* ---------- .xlsb 칸 고치기 (엑셀 이진 파일: 레코드 = 번호+길이+내용, 고칠 칸만 새로 쓰고 나머지는 원래 바이트 그대로) ---------- */
function cjRecs(u){const R=[];let i=0;while(i<u.length){const o=i;let t=u[i++];if(t&128)t=(t&127)|((u[i++]&127)<<7);let n=0,s=0,b;do{b=u[i++];n|=(b&127)<<s;s+=7}while(b&128);R.push({t,o,p:i,n,e:i+n});i+=n}return R}
function cjRec(t,pl){const h=t<128?[t]:[(t&127)|128,t>>7];let n=pl.length;do{h.push((n&127)|(n>127?128:0));n>>=7}while(n);const o=new Uint8Array(h.length+pl.length);o.set(h);o.set(pl,h.length);return o}
const cjJoin=L=>{const o=new Uint8Array(L.reduce((t,x)=>t+x.length,0));let i=0;L.forEach(x=>{o.set(x,i);i+=x.length});return o},cjU32=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n,true);return b},cjF64=n=>{const b=new Uint8Array(8);new DataView(b.buffer).setFloat64(0,n,true);return b};
const cjWs=s=>{const b=new Uint8Array(4+s.length*2),v=new DataView(b.buffer);v.setUint32(0,s.length,true);for(let i=0;i<s.length;i++)v.setUint16(4+i*2,s.charCodeAt(i),true);return b};
const cjIsCell=t=>(t>=1&&t<=11)||t===62;
// ed: Map 「행,열」 → {v:숫자|글자|null, mul8:열(그 줄 시급×8 수식), s:모양 번호}  ·  calc(행,열) → 수식 칸의 새 계산값
function cjSheet(u,ed,sst,calc){const R=cjRecs(u),v=new DataView(u.buffer,u.byteOffset,u.length),out=[],left=new Set(ed.keys());let row=-1,cut=false;const anchors=new Set(),kids=[];
  for(const q of R){if(q.t===0)row=v.getUint32(q.p,true);if((q.t===426||q.t===427)&&cut)continue;if(q.t===427)anchors.add(`${v.getUint32(q.p,true)},${v.getUint32(q.p+8,true)}`);
    if(!cjIsCell(q.t)){out.push(u.subarray(q.o,q.e));continue}cut=false;const c=v.getUint32(q.p,true),k=`${row},${c}`,x=ed.get(k),hd=u.slice(q.p,q.p+8);left.delete(k);if(x?.s!=null){hd[4]=x.s&255;hd[5]=(x.s>>8)&255;hd[6]=(x.s>>16)&255}
    if(x&&'v'in x){cut=true;if(x.mul8!=null){const rg=new Uint8Array([0x44,0,0,0,0,x.mul8,0xC0,0x1E,8,0,0x05]);rg.set(cjU32(row),1);out.push(cjRec(9,cjJoin([hd,cjF64(x.v),new Uint8Array(2),cjU32(rg.length),rg,cjU32(0)])))}
      else out.push(x.v==null||x.v===''?cjRec(1,hd):typeof x.v==='number'?cjRec(5,cjJoin([hd,cjF64(x.v)])):cjRec(7,cjJoin([hd,cjU32(sst(x.v))])));continue}
    if(q.t>=8&&q.t<=11){const f0=q.p+8+(q.t===9?8:q.t===8?4+v.getUint32(q.p+8,true)*2:1),tail=u.subarray(f0,q.e);if(tail[6]===1)kids.push(`${v.getUint32(f0+7,true)},${v.getUint32(q.e-4,true)}`);const n=calc?calc(row,c):undefined;
      if(typeof n==='number'){out.push(cjRec(9,cjJoin([hd,cjF64(n),tail])));continue}if(typeof n==='string'){out.push(cjRec(8,cjJoin([hd,cjWs(n),tail])));continue}}
    out.push(x?cjRec(q.t,cjJoin([hd,u.subarray(q.p+8,q.e)])):u.subarray(q.o,q.e))}
  const bad=[...left].filter(k=>{const x=ed.get(k);return x.v!=null&&x.v!==''});if(bad.length)throw new Error(`도급비 파일에 값을 넣을 칸이 없습니다 (${bad.slice(0,3).join(' / ')})`);
  // 같은 수식을 나눠 쓰는 칸(공유 수식)의 주인이 없어지면 안 됨
  if(kids.some(k=>!anchors.has(k)))throw new Error('도급비 파일의 수식 묶음을 유지하지 못했습니다.');return cjJoin(out)}
function cjStyles(u){const R=cjRecs(u),v=new DataView(u.buffer,u.byteOffset,u.length),xs=[];let on=false,nf=0,nx=0;for(const q of R){if(q.t===603)nf=v.getUint32(q.p,true);if(q.t===617){on=true;nx=v.getUint32(q.p,true)}else if(q.t===618)on=false;else if(on&&q.t===47)xs.push(u.slice(q.p,q.e))}
  if(!nf||!nx||xs.length!==nx)throw new Error('도급비 파일의 칸 모양을 읽지 못했습니다.');const add=[],map=new Map();
  return{yellow:s=>{if(!map.has(s)){const b=xs[s].slice();b[6]=nf&255;b[7]=nf>>8;b[14]|=0x10;map.set(s,nx+add.length);add.push(b)}return map.get(s)},
    write:()=>{const o=[];for(const q of R){if(q.t===603){o.push(cjRec(603,cjU32(nf+1)));continue}if(q.t===604){const f=new Uint8Array(68);f[0]=1;f.set([5,0,0,0,255,255,0,255],4);f.set([3,64,0,0,0,0,0,255],12);o.push(cjRec(45,f))}if(q.t===617){o.push(cjRec(617,cjU32(nx+add.length)));continue}if(q.t===618)add.forEach(b=>o.push(cjRec(47,b)));o.push(u.subarray(q.o,q.e))}return cjJoin(o)}}}
// 나눠 쓰는 수식을 읽을 때 시트 끝을 넘어간 자리(K1048584)는 처음으로 돌아온 자리(K8)임
const cjWrap=f=>f.replace(/(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(])/g,(a,x,c,y,r)=>{const i=xlIdx(c);return i<16384&&+r<=1048576?a:x+xlCol(i%16384)+y+((+r-1)%1048576+1)});
class CjCalc extends PyCalc{raw(sh,ref){const c=this.S[sh]?.[ref];if(!this.S[sh])return XE('#REF!');if(!c)return null;if(c.f)return this.cell(sh,ref,c,cjWrap(c.f));return c.t==='e'?XE(c.w||'#REF!'):c.v===''||c.v===undefined?null:c.v}}
/* 지난달 도급비 모양 그대로 이번 달 값만 넣기 */
async function cjExcel(){const T=cj.T,u8=new Uint8Array(cj.buf.slice(0));if(u8[0]!==0x50)throw new Error('지난달 도급비가 옛날 형식(.xls)입니다. 8월부터 쓰는 .xlsb 파일을 넣어 주세요.');await pyLib();await pyZipLib();const zip=await JSZip.loadAsync(u8);if(!zip.file('xl/workbook.bin'))throw new Error('지난달 도급비는 .xlsb 파일이어야 합니다. 엑셀에서 「Excel 바이너리 통합 문서(.xlsb)」로 저장해 주세요.');
  const ym=cj.ym,last=smLast(ym),M=+ym.slice(5),pages=cjPages(),X=cjPeople().map(p=>cjMonth(p,pages)),cap=T.r1-T.r0;if(X.length>cap)throw new Error(`청구내역서 줄이 ${cap}줄인데 이번 달은 ${X.length}명입니다. 지난달 파일의 청구내역서에 줄을 더 넣어 저장한 뒤 다시 올려 주세요.`);
  const bin=async n=>zip.file(n).async('uint8array'),wbU=await bin('xl/workbook.bin'),rel=await zip.file('xl/_rels/workbook.bin.rels').async('string'),rid={};(rel.match(/<Relationship\b[^>]*>/g)||[]).forEach(t=>{rid[t.match(/Id="([^"]+)"/)[1]]=t.match(/Target="([^"]+)"/)[1].replace(/^\/?(xl\/)?/,'xl/')});
  const wv=new DataView(wbU.buffer,wbU.byteOffset,wbU.length),str=o=>{const n=wv.getUint32(o,true);let s='';for(let i=0;i<n;i++)s+=String.fromCharCode(wv.getUint16(o+4+i*2,true));return[s,o+4+n*2]},WR=cjRecs(wbU),sh=[];WR.forEach(q=>{if(q.t===156){const[id,o]=str(q.p+8),[nm]=str(o);sh.push({q,nm,path:rid[id],i:sh.length})}});
  const att=[...T.att];for(const n of T.spare)if(att.length*10<X.length)att.push(n);if(att.length*10<X.length)throw new Error(`근태표 자리(${att.length*10}명)가 모자랍니다.`);
  const wb=XLSX.read(u8,{type:'array'}),E={},ed=(n,r,c,x)=>{const m=E[n]=E[n]||new Map(),k=`${r},${c}`;m.set(k,{...(m.get(k)||{}),...x})},st=cjStyles(await bin('xl/styles.bin')),su={};
  for(const n of[...att,T.bill,...T.covers]){const s=sh.find(x=>x.nm===n);if(!s?.path)throw new Error(`시트 「${n}」를 못 찾았습니다.`);su[n]=await bin(s.path)}
  // 근태표: 칸 색은 지난달 같은 요일 칸 모양(가장 많은 것)을 그대로 옮김. 공휴일 = 일요일 모양
  const stOf=u=>{const v=new DataView(u.buffer,u.byteOffset,u.length),m=new Map();let row=-1;cjRecs(u).forEach(q=>{if(q.t===0)row=v.getUint32(q.p,true);else if(cjIsCell(q.t))m.set(`${row},${v.getUint32(q.p,true)}`,u[q.p+4]|u[q.p+5]<<8|u[q.p+6]<<16)});return m};
  const kind=(Y,d,hol)=>{const w=new Date(+Y.slice(0,4),+Y.slice(5)-1,d).getDay();return w===0||hol?'s':w===6?'t':'w'},yy=d=>d?`${d.slice(2,4)}.${d.slice(5,7)}.${d.slice(8)}`:null,yyyy=d=>d?`${d.slice(0,4)}.${d.slice(5,7)}.${d.slice(8)}`:null;
  let pi=0;for(const n of att){const S=stOf(su[n]),pl=smLast(T.ym),mode=(rows,k)=>{const c=new Map();rows.forEach(r=>{for(let d=1;d<=pl;d++)if(kind(T.ym,d)===k){const s=S.get(`${r},${6+d}`);if(s!=null)c.set(s,(c.get(s)||0)+1)}});return[...c].sort((a,b)=>b[1]-a[1])[0]?.[0]};
    const off=[[4],[5],...[0,1,2,3,4,5,6,7].map(j=>Array.from({length:10},(_,s)=>6+s*8+j))],base={};['w','t','s'].forEach(k=>base[k]=off.map(r=>mode(r,k)));
    for(let d=1;d<=31;d++){const c=6+d,k=d<=last?kind(ym,d,cjOff(smYmd(ym,d))&&smWd(smYmd(ym,d))!==6):'w';ed(n,4,c,{v:d<=last?CJ_W[smWd(smYmd(ym,d))]:null,s:base[k][0]});ed(n,5,c,{v:d<=last?d:null,s:base[k][1]});for(let s=0;s<10;s++)for(let j=0;j<8;j++)if(S.has(`${6+s*8+j},${c}`))ed(n,6+s*8+j,c,{v:null,s:base[k][2+j]})}
    ed(n,5,39,{v:last});
    for(let s=0;s<10;s++,pi++){const r=6+s*8,x=X[pi];ed(n,r,1,{v:x?.p.nm??null});ed(n,r,2,{v:x?.p.sex||null});ed(n,r,3,{v:x?.p.dept||null});ed(n,r,4,{v:yy(x?.p.hire)});ed(n,r,5,{v:yy(x?.p.retire)});if(!x)continue;
      x.days.forEach(d=>{const c=6+d.d,k=kind(ym,d.d,d.hol);[d.code,...d.v].forEach((v,j)=>{const o={};if(v)o.v=typeof v==='number'?+v.toFixed(2):v;if(d.y)o.s=st.yellow(base[k][2+j]);if(v||d.y)ed(n,r+j,c,o)})})}}
  // 청구내역서
  for(let i=0;i<cap;i++){const r=T.r0+i,x=X[i],p=x?.p,B=(c,v)=>ed(T.bill,r,c,{v:v||null});if(p)B(1,p.dept);B(2,p?.nm);B(3,p?.sex);B(4,yyyy(p?.hire));B(5,yy(p?.retire));B(6,p?.wage);B(7,p?.pos);B(8,x?.I);B(9,x?.nn);B(10,0);B(11,x?.L);B(12,x?.M);B(13,x?.N);B(14,x?.O);B(15,x?.P);B(16,x?.Q);B(17,0);B(18,0);
    ed(T.bill,r,20,x&&x.U&&x.U===p.wage*8?{v:x.U,mul8:6}:{v:x?.U||null});B(27,0);B(28,0);B(29,x?.AD);B(30,p?.dorm)}
  const same=T.ym===ym;if(!same)for(let r=T.q0;r<T.q1;r++)for(let c=1;c<48;c++){const o=wb.Sheets[T.bill][XLSX.utils.encode_cell({r,c})];if(o&&(o.v!=null||o.f))ed(T.bill,r,c,{v:null})}
  const bd=cj.p.bd||`${cjNextYm(ym)}-02`;T.covers.forEach(n=>Object.entries(wb.Sheets[n]).forEach(([k,c])=>{if(k[0]!=='!'&&/^20\d\d\s*년\s*\d{1,2}월\s*\d{1,2}일$/.test(String(c.v??'').trim())){const a=XLSX.utils.decode_cell(k);ed(n,a.r,a.c,{v:`${bd.slice(0,4)} 년 ${bd.slice(5,7)}월 ${bd.slice(8)}일`})}}));
  // 고친 값으로 보이는 시트의 수식 값을 미리 계산(「제한된 보기」에서도 보이게). 엑셀은 열 때 다시 계산
  for(const[n,m]of Object.entries(E))m.forEach((x,k)=>{if(!('v'in x))return;const[r,c]=k.split(',').map(Number),a=XLSX.utils.encode_cell({r,c});if(x.v==null)delete wb.Sheets[n][a];else wb.Sheets[n][a]={t:typeof x.v==='number'?'n':'s',v:x.v}});
  const C=new CjCalc(wb.Sheets,[]),calc=n=>(r,c)=>{const a=XLSX.utils.encode_cell({r,c}),o=wb.Sheets[n][a];if(!o?.f)return undefined;const z=C.cell(n,a,o,cjWrap(o.f));return typeof z==='number'?+z.toPrecision(15):typeof z==='string'?z:undefined};
  const sU=await bin('xl/sharedStrings.bin'),sR=cjRecs(sU),h=sR.find(q=>q.t===159),sv=new DataView(sU.buffer,sU.byteOffset,sU.length);let n0=sv.getUint32(h.p+4,true);const sm0=new Map(),sAdd=[],sst=s=>{if(!sm0.has(s)){sm0.set(s,n0+sAdd.length);sAdd.push(cjRec(19,cjJoin([new Uint8Array(1),cjWs(s)])))}return sm0.get(s)};
  for(const n of Object.keys(su))zip.file(sh.find(x=>x.nm===n).path,cjSheet(su[n],E[n]||new Map(),sst,calc(n)));if(C.err)console.warn('충주 수식 계산 못 한 칸',C.err,C.errs);
  zip.file('xl/sharedStrings.bin',cjJoin(sR.flatMap(q=>q.t===159?[cjRec(159,cjJoin([cjU32(sv.getUint32(h.p,true)+sAdd.length),cjU32(n0+sAdd.length)]))]:q.t===160?[...sAdd,sU.subarray(q.o,q.e)]:[sU.subarray(q.o,q.e)])));zip.file('xl/styles.bin',st.write());
  // 통합문서: 열 때 다시 계산, 지난달 퇴직금 개인 시트는 숨김, 근태표가 더 필요하면 숨긴 시트를 보이게
  const hide=new Set(same?[]:T.gone),wo=wbU.slice(),ov=new DataView(wo.buffer);sh.forEach(s=>{if(hide.has(s.nm))ov.setUint32(s.q.p,1,true);else if(att.includes(s.nm))ov.setUint32(s.q.p,0,true)});WR.forEach(q=>{if(q.t===157)wo[q.e-2]|=1;if(q.t===158&&hide.has(sh[ov.getUint32(q.p+24,true)]?.nm)){ov.setUint32(q.p+24,0,true);ov.setUint32(q.p+20,0,true)}});zip.file('xl/workbook.bin',wo);
  // 글상자 「11 월분」
  for(const n of[...att,T.bill,...T.covers]){const pt=sh.find(x=>x.nm===n).path,rp=pt.replace(/([^/]+)$/,'_rels/$1.rels'),t=await zip.file(rp)?.async('string');for(const m of(t||'').matchAll(/drawings\/(drawing\d+\.xml)/g)){const f='xl/drawings/'+m[1],x=await zip.file(f).async('string');zip.file(f,x.replace(/<a:t>\s*\d{1,2}\s*<\/a:t>(?=(?:(?!<a:t>)[\s\S])*?<a:t>\s*월)/g,`<a:t>${M}</a:t>`))}}
  // 줄 찾기표·계산 순서표는 칸이 바뀌면 안 맞으므로 뺌(없으면 엑셀이 다시 만듦)
  for(const f of Object.keys(zip.files)){if(/binaryIndex\d+\.bin$|calcChain\.bin$/.test(f))zip.remove(f);else if(/\.rels$/.test(f)){const t=await zip.file(f).async('string'),z=t.replace(/<Relationship\b[^>]*(binaryIndex\d+|calcChain)\.bin"[^>]*\/>/g,'');if(z!==t)zip.file(f,z)}}
  const ct=await zip.file('[Content_Types].xml').async('string');zip.file('[Content_Types].xml',ct.replace(/<Override\b[^>]*(binaryIndex\d+|calcChain)\.bin"[^>]*\/>/g,''));
  const out=await zip.generateAsync({type:'uint8array',compression:'DEFLATE'}),nm=cj.fname.replace(/20\d\d\s*년\s*\d{1,2}\s*월/,`${ym.slice(0,4)}년 ${M}월`).replace(/\s*(수정)?\s*ver\s*\d+/i,'').replace(/\s*\(\d+\)(?=\.xlsb$)/i,'');return{u8:out,name:nm.includes(`${M}월`)?nm:`${ym.slice(0,4)}년 ${M}월 충주 도급비.xlsb`,X}}
/* ---------- 화면 ---------- */
function renderCjView(){if(!cjIsTab())return;showErpView('cjView');show($('addBtn'),false);if(cj.saved===null){cjList(true);return}cjUi();cjGcuTry()}
function cjUi(){if(!cjIsTab())return;const f=t=>{const d=new Date(t);return isNaN(d)?'':`${d.getMonth()+1}/${d.getDate()} ${smP2(d.getHours())}:${smP2(d.getMinutes())}`},np=(cj.pdf||[]).length;
  $('cjSaved').innerHTML=`<option value="">${cj.saved?.length?'저장한 달 고르기':'저장한 달 없음'}</option>`+(cj.saved||[]).map(x=>`<option value="${esc(x.ym)}"${x.ym===cj.ym?' selected':''}>${esc(x.ym.slice(0,4))}년 ${+x.ym.slice(5)}월 · ${esc(f(x.saved_at))}${x.saved_by?' '+esc(x.saved_by):''}</option>`).join('');
  $('cjNameP').textContent=np?`✓ ${[...new Set(cj.pdf.map(x=>x.file))].join(', ')} · ${np}장`:'스캔 PDF (여러 개 가능)';$('cjNameG').textContent=cj.g?`✓ ${cj.gname} · 충주 ${Object.keys(cj.g).length}명`:'눌러서 고르거나 끌어다 놓기 (여러 개 가능)';$('cjNameT').textContent=cj.T?`✓ ${cj.fname} · ${+cj.T.ym.slice(5)}월 · ${cj.T.people.length}명`:'지난달 도급비 .xlsb';
  const out=$('cjOut');if(!cj.T){out.innerHTML=np||cj.g?'<div class="ml-msg">③ 지난달 도급비를 넣으면 사람·시급·서식을 그대로 이어받아 비교를 시작합니다.</div>':'';return}
  keepScroll('cjOut',()=>cj.ym+'|'+cjWho,()=>{out.innerHTML=cjHtml()})}
function cjRecTxt(r){return r?`${smHm(r[0])||'?'}~${smHm(r[1])||'?'}`:''}
function cjHtml(){const pages=cjPages(),ym=cj.ym,M=+ym.slice(5),A=cjPeople().map(p=>cjMonth(p,pages)),who=A.some(x=>x.p.k===cjWho)?cjWho:'',L=A.filter(x=>!who||x.p.k===who),todo=A.reduce((t,x)=>t+x.todo,0);
  const nameOpt=(L2,cur,none)=>`<option value="${none[0]}">${none[1]}</option>${L2.map(p=>`<option value="${esc(p.k)}"${cur===p.k?' selected':''}>${esc(p.nm)}</option>`).join('')}`;
  const odd=pages.P.filter(x=>{const p=pages.m.get(x);return!p||cj.p.page[x.key]!=null||(cjKey(p.nm)!==cjKey(x.name)&&cj.ids[x.id]!==p.k)}),bad=(cj.pdf||[]).filter(x=>x.bad),wrong=(cj.pdf||[]).filter(x=>!x.bad&&x.ym!==ym),miss=pages.P.filter(x=>x.miss);
  const gs=Object.keys(cj.g||{}).filter(n=>Object.keys(cj.g[n]).some(d=>d.startsWith(ym))),used=new Set(A.map(x=>x.gn).filter(Boolean)),gLeft=gs.filter(n=>!used.has(n)&&!cj.p.add.some(a=>cjKey(a.nm)===cjKey(n))),gOdd=cj.g?A.filter(x=>x.gn?swNorm(x.gn)!==x.p.k:true):[];
  const noP=cj.pdf?.length?A.filter(x=>!x.pg.length):[],none=A.filter(x=>x.none),warn=[];if(bad.length)warn.push(`PDF에서 못 읽은 쪽: ${bad.map(x=>`${x.pn}쪽(${esc(x.bad)})`).join(', ')}`);if(wrong.length)warn.push(`다른 달 PDF라 안 쓴 쪽: ${wrong.map(x=>`${x.pn}쪽 ${esc(x.name)} ${+x.ym.slice(5)}월`).join(', ')}`);if(miss.length)warn.push(`날짜를 못 읽은 줄이 있는 쪽: ${miss.map(x=>`${x.pn}쪽 ${esc(x.name)} ${x.miss}줄`).join(', ')} — PDF를 보고 확인해 주세요.`);
  if(noP.length)warn.push(`PDF에 없는 사람: ${noP.map(x=>esc(x.p.nm)).join(', ')}${noP.some(x=>x.hasG)?' — 가치업만으로 계산합니다.':''}`);if(none.length)warn.push(`이달 기록이 하나도 없는 사람: ${none.map(x=>esc(x.p.nm)).join(', ')} — 퇴사일을 넣거나 「빼기」를 누르세요.`);if(cj.T.ym!==gbPrevYm(ym)&&cj.T.ym!==ym)warn.push(`넣은 도급비가 바로 지난달이 아니라 ${+cj.T.ym.slice(5)}월 파일입니다.`);if(cj.T.ym===ym)warn.push(`넣은 도급비가 이번 달(${M}월) 파일입니다. 지난달 무급을 몰라 첫 주 주휴가 다를 수 있습니다.`);
  const hol=cjHol(),dayOpt=Array.from({length:smLast(ym)},(_,i)=>i+1).filter(d=>smWd(smYmd(ym,d))%6!==0&&!hol.includes(d));
  const rows=L.flatMap(x=>x.days.filter(d=>cjAll&&who?(d.P||d.G||d.abs||d.y):(d.y||d.pick||d.abs||(d.late&&d.c))).map(d=>({x,d})));
  const B=(d,k,v,t,on)=>`<button type="button" class="${on?'on':''}" data-cj${k}="${esc(d.key)}" data-v="${v}">${t}</button>`;
  const pick=(x,d)=>{let h='';if(d.y&&!(d.abs&&!d.diff)||d.pick){const cur=d.pick||(d.todo&&!d.abs?'':'p');h+=(d.cP?B(d,'pick','p','PDF대로',cur==='p'):'')+(d.cG?B(d,'pick','g','가치업대로',cur==='g'):'')+(d.diff?B(d,'pick','x','안 나옴',cur==='x'):'')+B(d,'pick','m','직접 넣기',cur==='m');if(d.pick==='m')h+=`<span class="cj-man"><input data-cjman="${esc(d.key)}" data-i="0" value="${d.man?smHm(d.man[0]):''}" placeholder="08:30"> ~ <input data-cjman="${esc(d.key)}" data-i="1" value="${d.man?smHm(d.man[1]):''}" placeholder="20:30"></span>`}
    if(d.abs)h+=Object.entries(CJ_LV).map(([v,t])=>B(d,'lv',v,t,d.lv===v)).join('');if(d.late&&d.c||d.nl)h+=`<span class="cj-late">${B(d,'late','0','지각 빼기',!d.nl)}${B(d,'late','1','안 빼기',d.nl)}</span>`;return h};
  const cnt=A.map(x=>[x.p,x.days.filter(d=>d.diff).length,x.todo]);
  const inp=(x,k,auto,cls='')=>`<input class="cj-in ${cls}" data-n="${esc(x.p.k)}" data-k="${k}" value="${smHas(x.s[k])?esc(typeof x.s[k]==='number'?slN(x.s[k]):x.s[k]):''}" placeholder="${esc(auto===''||auto==null?'':typeof auto==='number'?slN(auto):auto)}">`,z=v=>v?+v.toFixed(2):'';
  return`${warn.map(w=>`<p class="sws-warn">${w}</p>`).join('')}
  <div class="py-bar"><label>만들 달 <input type="month" class="dg-in" id="cjYm" value="${ym}"></label><span>유급휴일 ${hol.map(d=>`<button type="button" class="cj-hol" data-cjhol="${d}" title="누르면 뺌">${M}/${d}(${CJ_W[smWd(smYmd(ym,d))]}) ×</button>`).join('')||'없음'} <select id="cjHolAdd"><option value="">＋ 추가</option>${dayOpt.map(d=>`<option value="${d}">${M}/${d} (${CJ_W[smWd(smYmd(ym,d))]})</option>`).join('')}</select></span></div>
  ${odd.length||gLeft.length||gOdd.length?`<div class="py-pair"><b>이름 맞추기</b>${odd.map(x=>`<label>PDF ${x.pn}쪽 ${esc(x.name||'이름 못 읽음')} = <select data-cjpage="${esc(x.key)}">${nameOpt(pages.L,pages.m.get(x)?.k,['-','(없음)'])}</select></label>`).join('')}${gOdd.map(x=>`<label>${esc(x.p.nm)} = 가치업 <select data-cjpair="${esc(x.p.k)}"><option value="">없음</option>${gs.map(n=>`<option${n===x.gn?' selected':''}>${esc(n)}</option>`).join('')}</select></label>`).join('')}
    ${[...new Set([...odd.filter(x=>!pages.m.get(x)&&x.name).map(x=>x.name),...gLeft])].map(n=>`<button type="button" class="ghost sm" data-cjadd="${esc(n)}">＋ 새 사람 「${esc(n)}」 도급비에 넣기</button>`).join('')}</div>`:''}
  <div class="sws-card"><div class="sws-h"><b>① 확인할 날</b> <span>다른 날 ${A.reduce((t,x)=>t+x.days.filter(d=>d.diff).length,0)}건 · 아직 안 고른 날 <b class="${todo?'sm-ng':'sm-ok'}">${todo}건</b></span></div>
  <div class="py-bar"><label>사람 <select id="cjWho"><option value="">전체 ${A.length}명</option>${cnt.map(([p,n,t])=>`<option value="${esc(p.k)}"${p.k===who?' selected':''}>${esc(p.nm)} · 다름 ${n}${t?` · 안 고름 ${t}`:''}</option>`).join('')}</select></label>${who?`<label><input type="checkbox" id="cjAll"${cjAll?' checked':''}> 같은 날도 모두 보기</label>`:''}</div>
  ${rows.length?`<div class="py-wrap cj-list"><table class="py-list"><thead><tr><th>날짜</th><th>이름</th><th>업체 PDF</th><th>가치업</th><th>이유</th><th>고르기</th><th>들어갈 값</th></tr></thead><tbody>${rows.map(({x,d})=>`<tr class="${d.todo?'cj-todo':d.pick||d.lv?'done':''}"><td>${M}/${d.d} (${CJ_W[d.w]})</td><td>${esc(x.p.nm)}</td><td>${d.P&&(d.P.i!=null||d.P.o!=null)?cjRecTxt([d.P.i,d.P.o]):x.pg.length?(d.P?'손글씨':'기록 없음'):'PDF 없음'}<small>${esc(cjLab(d.cP))}</small>${d.P?.img?`<img class="cj-img" src="${esc(d.P.img)}" alt="PDF 원본">`:''}</td><td>${d.G?cjRecTxt(d.G):x.hasG?'기록 없음':'가치업 없음'}<small>${esc(cjLab(d.cG))}</small></td><td class="${d.y?'ng':''}">${esc(d.why||(d.abs?'안 나온 날':d.late?`지각 ${d.late}분`:''))}${d.why&&d.late?`<small>지각 ${d.late}분</small>`:''}</td><td class="py-pick">${pick(x,d)}</td><td>${d.todo?'<b class="sm-ng">고르세요</b>':esc([d.code,d.v.some(Boolean)?CJ_F.map((f,i)=>d.v[i]?`${f} ${+d.v[i].toFixed(2)}`:'').filter(Boolean).join(' · '):''].filter(Boolean).join(' / ')||'빈칸')}</td></tr>`).join('')}</tbody></table></div>`:`<div class="ml-msg">${cj.pdf?.length||cj.g?'확인할 날이 없습니다.':'① PDF와 ② 가치업을 넣어 주세요.'}</div>`}</div>
  <div class="sws-card"><div class="sws-h"><b>② ${M}월 청구내역</b> <span>노란 칸의 회색 글자는 자동 값입니다. 다르면 직접 넣으세요. 퇴직금은 자동으로 만들지 않습니다.</span></div>
  <div class="sws-scroll"><table class="sws-ded sm-t"><thead><tr><th>이름</th><th>입사일</th><th>퇴사일</th><th>시급</th><th>직책<br>시급</th><th>기본<br>시간</th><th>무급</th><th>연차</th><th>지각<br>조퇴</th><th>연장</th><th>특근</th><th>특근<br>연장</th><th>심야</th><th>만근<br>(연차수당)</th><th>전월<br>소급</th><th>기숙사비</th><th>직접비계</th><th></th></tr></thead><tbody>${A.map(x=>`<tr><td class="l">${esc(x.p.nm)}${x.p.isNew?' <span class="sws-tag">새 사람</span>':''}${x.todo?` <span class="sws-tag sm-lv">안 고름 ${x.todo}</span>`:''}${x.tail?`<br><button type="button" class="ghost sm" data-cjret="${esc(x.p.k)}" data-v="${x.tail}" title="이 날 뒤로 기록이 없습니다">${M}/${+x.tail.slice(8)} 퇴사로 넣기</button>`:''}</td><td class="in">${inp(x,'hire',x.p.hire||'날짜','cj-d')}</td><td class="in">${inp(x,'retire',x.p.retire||'','cj-d')}</td><td class="in">${inp(x,'wage',x.p.wage)}</td><td class="in">${inp(x,'pos',x.p.pos||'')}</td><td class="in">${inp(x,'I',x.Ia)}</td><td>${z(x.nn)}</td><td class="in">${inp(x,'L',x.yc||'')}</td><td>${z(x.M)}</td><td>${z(x.N)}</td><td>${z(x.O)}</td><td>${z(x.P)}</td><td>${z(x.Q)}</td><td class="in">${inp(x,'U',x.manA||'')}</td><td class="in">${inp(x,'AD','')}</td><td class="in">${inp(x,'dorm',x.p.dorm||'')}</td><td>${slN(x.AF)}</td><td><button type="button" class="ghost sm" data-cjout="${esc(x.p.k)}">빼기</button></td></tr>`).join('')}</tbody></table></div>
  ${Object.keys(cj.p.out).length?`<p class="sws-note">뺀 사람: ${cjPeople(true).filter(p=>cj.p.out[p.k]).map(p=>`${esc(p.nm)} <button type="button" class="ghost sm" data-cjback="${esc(p.k)}">다시 넣기</button>`).join(' ')}</p>`:''}
  <div class="py-bar sws-bar2"><label>표지 청구 날짜 <input type="date" class="dg-in" id="cjBd" value="${esc(cj.p.bd||`${cjNextYm(ym)}-02`)}"></label><span class="sws-sum">직접비 합계 <b>${slN(A.reduce((t,x)=>t+x.AF,0))}</b></span><button type="button" class="primary sm" id="cjXlsx">${M}월 도급비 엑셀 받기</button></div>
  ${cj.T.gone.length&&cj.T.ym!==ym?`<p class="sws-note">지난달 퇴직금 시트(${cj.T.gone.map(esc).join(', ')})는 지우지 않고 숨겨 두고, 청구내역서 퇴직금 줄은 비웁니다.</p>`:''}</div>
  <div class="sws-card"><div class="sws-h"><b>③ ${M}월 근태표 미리보기</b> <span>노란 칸 = PDF와 가치업이 다르거나 아직 안 고른 날</span></div><div class="sws-scroll">${L.slice(0,who?1:40).map(x=>`<table class="sws-days cj-days"><colgroup><col class="nm"><col class="lb">${'<col>'.repeat(x.days.length)}</colgroup><tr class="hd"><th rowspan="8">${esc(x.p.nm)}</th><th>날짜</th>${x.days.map(d=>`<td class="${d.w===6&&!d.hol?'sat':d.off?'sun':''}">${d.d}<br>${CJ_W[d.w]}</td>`).join('')}</tr>${['출근','잔업','특근','특근잔업','야간','지각조퇴'].map((l,i)=>`<tr><th>${l}</th>${x.days.map(d=>`<td class="${d.y?'cj-y':d.w===6&&!d.hol?'sat':d.off?'sun':''}">${esc(i?z(d.v[i-1]):d.code)}</td>`).join('')}</tr>`).join('')}</table>`).join('')}</div></div>${cjSlTab(A)}`}
/* ---------- 저장 ---------- */
function cjSaveMsg(t,k){const m=$('cjSaveMsg');m.textContent=t||'';m.className=k||''}
async function cjList(first){try{const{data,error}=await sb.from('erp_pay_months').select('ym,saved_by,saved_at').eq('site',CJ_CO).order('ym',{ascending:false});if(error)throw error;cj.saved=data||[]}catch(e){cj.saved=cj.saved||[];cjSaveMsg('저장 목록을 못 불러왔습니다: '+(e.message||e),'bad')}
  if(first&&!cj.T&&cj.saved.length)await cjOpen(cj.saved[0].ym);else cjUi();if(first)cjGcuTry()}
async function cjFetch(ym){const{data,error}=await sb.from('erp_pay_months').select('data').eq('site',CJ_CO).eq('ym',ym).maybeSingle();if(error)throw error;return data?.data||null}
async function cjOpen(ym){cjMsg('불러오는 중…');try{const D=await cjFetch(ym);if(!D)throw new Error('저장본이 비어 있습니다.');const buf=D.file?smUnB64(D.file.b64):null,T=buf?await cjParseT(buf,D.file.name):null;Object.assign(cj,{ym,buf,T,fname:D.file?.name||'',pdf:D.pdf||null,g:D.g||null,gname:D.gname||'',ids:D.ids||{},p:{...cjNewP(),...(D.p||{})}});cjGFiles=null;cjMsg('')}catch(e){cjMsg('불러오지 못했습니다: '+(e.message||e),true)}cjUi()}
function cjTouch(){if(!cj.ym)return;clearTimeout(cjTimer);cjSaveMsg('저장 중…');cjTimer=setTimeout(cjSave,1200)}
async function cjSave(){clearTimeout(cjTimer);cjTimer=null;if(!cj.ym||!(cj.T||cj.pdf))return;const ym=cj.ym;try{if(cj.T)cjPages().m.forEach((p,x)=>{if(p&&x.id)cj.ids[x.id]=p.k}); // 사번 짝은 다음 달에도 씀(서버에만 저장)
  const{error}=await sb.from('erp_pay_months').upsert({site:CJ_CO,ym,data:{v:1,file:cj.buf?{name:cj.fname,b64:smB64(cj.buf)}:null,pdf:cj.pdf,g:cj.g,gname:cj.gname,ids:cj.ids,p:cj.p},saved_by:myAccount?.name||null,saved_at:new Date().toISOString()},{onConflict:'site,ym'});if(error)throw error;cjSaveMsg(`✓ ${+ym.slice(5)}월 자동 저장됨 ${autoHm()}`,'ok');if(!cj.saved?.some(x=>x.ym===ym)&&cj.ym===ym)await cjList()}catch(e){cjSaveMsg('저장 못 함: '+(e.message||e),'bad')}}
/* ---------- 파일 넣기 ---------- */
// 달 바꾸기: 저장해 둔 그 달 고른 것이 있으면 이어서, 없으면 새로. 넣어 둔 파일은 그대로 씀
async function cjGo(ym){if(ym===cj.ym)return;if(cjTimer)await cjSave();let D=null;if(cj.saved?.some(x=>x.ym===ym))D=await cjFetch(ym);cj.p={...cjNewP(),...(D?.p||{})};cj.ids={...(D?.ids||{}),...cj.ids};if(D?.pdf&&!cj.pdf?.some(x=>x.ym===ym))cj.pdf=D.pdf;if(D?.g)cj.g={...D.g,...(cj.g||{})};if(D?.file&&!cj.buf){cj.buf=smUnB64(D.file.b64);cj.fname=D.file.name;cj.T=await cjParseT(cj.buf,cj.fname)}cj.ym=ym}
async function cjPutT(f){if(!f)return;cjMsg('지난달 도급비를 읽는 중…');try{const buf=await f.arrayBuffer(),T=await cjParseT(buf,f.name);if(new Uint8Array(buf)[0]!==0x50)throw new Error('옛날 형식(.xls)입니다. 8월부터 쓰는 .xlsb 도급비를 넣어 주세요.');Object.assign(cj,{buf,T,fname:f.name});if(!cj.ym||!cj.pdf?.some(x=>x.ym===cj.ym))await cjGo(cjNextYm(T.ym));if(cjGFiles)await cjPutG(cjGFiles,true);cjMsg('');cjUi();cjTouch()}catch(e){cjMsg(e.message||String(e),true)}}
async function cjPutP(files){files=[...(files||[])];if(!files.length||cjBusy)return;cjBusy=true;try{for(const f of files){cjMsg(`${f.name} 읽는 중… (한 장에 몇 초 걸립니다)`);const L=await cjRead(f,(i,n)=>cjMsg(`${f.name} 읽는 중… ${i}/${n}장`));if(L.every(x=>x.bad))throw new Error(`${f.name}: ${L[0]?.bad||'읽을 쪽이 없습니다.'}`);L.forEach(x=>{x.file=f.name;x.key=`${f.name}#${x.pn}`});
      const c={};L.forEach(x=>{if(x.ym)c[x.ym]=(c[x.ym]||0)+1});const ym=Object.entries(c).sort((a,b)=>b[1]-a[1])[0][0],keep=ym===cj.ym?(cj.pdf||[]).filter(x=>x.file!==f.name):[];
      // 같은 이름 파일을 다시 넣으면 그 파일 쪽 짝만 지움(사람이 고른 날은 남김)
      await cjGo(ym);cj.pdf=[...keep,...L];L.forEach(x=>delete cj.p.page[x.key])}cjMsg('');cjUi();cjTouch()}catch(e){cjMsg('PDF를 읽지 못했습니다: '+(e.message||e),true);cjUi()}finally{cjBusy=false}}
async function cjPutG(files,shared){files=[...(files||[])];if(!files.length)return;if(!shared)cjMsg('가치업 기록을 읽는 중…');try{const g=await cjParseG(files,new Set((cj.T?.people||[]).map(p=>p.k)));cjGFiles=files;if(!Object.keys(g).length){if(shared)return;throw new Error('넣은 가치업 파일에 충주 사람이 없습니다. 시트 이름이 「충주 이름」인 파일을 넣어 주세요.')}
    const m={...(cj.g||{})};Object.entries(g).forEach(([k,v])=>m[k]={...(m[k]||{}),...v});cj.g=m;cj.gname=files.map(f=>f.name).join(', ');if(!shared)cjMsg('');cjUi();if(cj.ym)cjTouch()}catch(e){cjMsg(e.message||String(e),true)}}
async function cjGcuTry(){try{await gcuLoad();if(cj.g||!GCU.files||cjGcuVer===GCU.ver)return;cjGcuVer=GCU.ver;await cjPutG(GCU.files,true)}catch(e){console.warn('충주 가치업 같이 쓰기',e)}}
$('cjFileP').onchange=e=>{cjPutP(e.target.files);e.target.value=''};$('cjFileG').onchange=e=>{cjPutG(e.target.files);e.target.value=''};$('cjFileT').onchange=e=>{cjPutT(e.target.files[0]);e.target.value=''};
[['cjDropP',f=>cjPutP(f)],['cjDropG',f=>cjPutG(f)],['cjDropT',f=>cjPutT(f[0])]].forEach(([id,fn])=>{const el=$(id);el.addEventListener('dragover',e=>{e.preventDefault();el.classList.add('over')});el.addEventListener('dragleave',()=>el.classList.remove('over'));el.addEventListener('drop',e=>{e.preventDefault();el.classList.remove('over');fn([...e.dataTransfer.files])})});
['dragover','drop'].forEach(t=>window.addEventListener(t,e=>{if(cjIsTab()&&e.dataTransfer?.types?.includes('Files'))e.preventDefault()}));
$('cjSaved').onchange=async e=>{const ym=e.target.value;if(!ym||ym===cj.ym)return;if(cjTimer)await cjSave();cjOpen(ym)};
$('cjView').addEventListener('change',async e=>{const t=e.target;if(!cj.T)return;const D=t.dataset;
  if(t.id==='cjWho'){cjWho=t.value;cjUi();return}if(t.id==='cjAll'){cjAll=t.checked;cjUi();return}
  if(t.id==='cjYm'){if(/^20\d\d-\d\d$/.test(t.value))try{await cjGo(t.value)}catch(er){cjMsg(er.message||String(er),true)}}
  else if(t.id==='cjHolAdd'){if(t.value)cj.p.hol=[...cjHol(),+t.value].sort((a,b)=>a-b)}else if(t.id==='cjBd')cj.p.bd=t.value;
  else if(D.cjpage!=null)cj.p.page[D.cjpage]=t.value;else if(D.cjpair!=null)cj.p.pair[D.cjpair]=t.value;
  else if(D.cjman!=null){const m=t.value.trim().match(/^(\d{1,2}):?(\d{2})$/),a=cj.p.man[D.cjman]=cj.p.man[D.cjman]||[null,null];if(!m||+m[1]>23||+m[2]>59){if(t.value.trim())alert('시각은 08:30처럼 넣어 주세요.');a[+D.i]=null}else{a[+D.i]=+m[1]*60+ +m[2]}if(a[0]!=null&&a[1]!=null)a[1]=a[1]%1440+(a[1]%1440<=a[0]?1440:0)}
  else if(t.classList.contains('cj-in')){const s=cj.p.s[D.n]=cj.p.s[D.n]||{},k=D.k,raw=t.value.trim();if(!raw)delete s[k];else if(k==='hire'||k==='retire'){const v=cjDate(raw);if(!v){alert('날짜는 2026-12-01처럼 넣어 주세요.');cjUi();return}s[k]=v}else{const v=+raw.replace(/,/g,'');if(!isFinite(v)){alert('숫자로 넣어 주세요.');cjUi();return}s[k]=v}}
  else return;cjUi();cjTouch()});
$('cjView').addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||!cj.T)return;const D=t.dataset,tg=(o,k,v)=>{if(o[k]===v)delete o[k];else o[k]=v};
  if(D.cjpick)tg(cj.p.pick,D.cjpick,D.v);else if(D.cjlv)tg(cj.p.lv,D.cjlv,D.v);else if(D.cjlate)cj.p.late[D.cjlate]=+D.v;else if(D.cjhol)cj.p.hol=cjHol().filter(d=>d!==+D.cjhol);
  else if(D.cjadd){const e=cjEmp(D.cjadd);cj.p.add.push({nm:D.cjadd,...(e?.hire_date?{hire:String(e.hire_date).slice(0,10)}:{}),wage:cj.T.people.map(p=>p.wage).sort((a,b)=>a-b)[0]||0})}
  else if(D.cjret)(cj.p.s[D.cjret]=cj.p.s[D.cjret]||{}).retire=D.v;
  else if(D.cjout)cj.p.out[D.cjout]=1;else if(D.cjback)delete cj.p.out[D.cjback];
  else if(t.id==='cjXlsx'){const n=cjPeople().map(p=>cjMonth(p,cjPages())).reduce((s,x)=>s+x.todo,0);if(n&&!confirm(`아직 안 고른 날이 ${n}건 있습니다. 그 날은 빈칸(노란색)으로 나옵니다. 그래도 받을까요?`))return;t.disabled=true;try{const r=await cjExcel(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([r.u8],{type:'application/vnd.ms-excel.sheet.binary.macroEnabled.12'}));a.download=r.name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1500)}catch(er){alert('엑셀을 만들지 못했습니다: '+(er.message||er))}finally{t.disabled=false}return}
  else return;cjUi();cjTouch()});
/* ===================== v256: 충주 급여명세서 =====================
   모양·수식은 실제 「에스비씨리니어 N월 급여명세서.xlsx」(26.6~11월 112장) 그대로: 시급 = 그해 최저시급, 시간 = 도급비와 같은 시간, 소득세 = 지급합계×3.3%, 급여지급일 = 다음 달 15일.
   만근수당은 명세서에 없음. 선지급은 「가불」 탭, 나머지 공제(기숙사비·가스비·관리비·4대보험 등)와 소급분·연차수당은 매달 달라 직접 넣음. 저장 = cj.p.sl (도급비와 같은 저장본) */
const CJ_SL_D=[['np','국민연금'],['hi','건강보험'],['ei','고용보험'],['lt','장기요양'],['rent','기숙사비'],['gas','가스비'],['mg','관리비'],['cl','청소비']];
let cjSlWho='';
const cjSlWage=()=>+cj.p.slW||dgMinW(+cj.ym.slice(0,4)),cjSlPay=()=>cj.p.slPay||`${cjNextYm(cj.ym)}-15`;
const cjSlDs=p=>{const[Y,M,D]=cjSlPay().split('-');return p?`${Y}년${M}월${D}일`:`${Y} 년 ${M} 월 ${D} 일`};
function cjSlip(o){const s=(cj.p.sl||{})[o.p.k]||{},num=(k,d)=>smHas(s[k])?+s[k]||0:d,W=cjSlWage(),H=o.p.pos||0,I=num('I',o.I),{M,N,O,P,Q}=o;
  const pos=H?xr(I*H+((N+O)*1.5+P*2+Q*.5)*H,-1):0,ad=num('ad',0),lv=num('lv',0),xa=num('xa',0),pay=slDown(xr(W*(I+N*1.5+O*1.5+P*2+Q*.5)+pos+ad+lv+xa,2)),late=M*W,advA=gbAdvSum(CJ_CO,cj.ym,o.p.nm),adv=num('adv',advA);
  const ded=CJ_SL_D.map(([k,l])=>[l,num(k,0)]).filter(x=>x[1]);if(num('oa',0))ded.push([s.ol||'기타공제',num('oa',0)]);
  const ins=['np','hi','ei','lt'].some(k=>num(k,0)),taxA=xr(pay*.033,-1),tax=num('tax',taxA),sum=ded.reduce((t,x)=>t+x[1],0)+late+adv+tax;
  // 명세표 공제 칸은 지각·선지급·소득세 줄 빼고 6줄. 넘으면 마지막 줄에 합침
  const D6=ded.length>6?[...ded.slice(0,5),['기타공제',ded.slice(5).reduce((t,x)=>t+x[1],0)]]:ded;
  return{o,s,p:o.p,W,H,I,M,N,O,P,Q,pos,ad,lv,xa,pay,late,adv,advA,ded:D6,ins,tax,taxA,sum,net:slDown(xr(pay-sum,2))}}
function cjSlRows(c){const d=i=>c.ded[i]||['',0],W=c.W;return{L:[['기본급(H)',c.I,c.I*W],['연장수당(H)',c.N,c.N*W*1.5],['특근수당(H)',c.O,c.O*W*1.5],['특근연장 수당(H)',c.P,c.P*W*2],['심야수당(H)',c.Q,c.Q*W*.5],[c.pos?'직책수당':'',null,c.pos],['소급분',null,c.ad],[c.lv?'연차수당':'',null,c.lv],[c.xa?c.s.xl||'기타':'',null,c.xa]],
  D:[d(0),d(1),d(2),d(3),['지각/조퇴(H)',c.late],['선지급',c.adv],d(4),d(5),['소득세/지방소득세',c.tax]]}}
const cjSlStrip=c=>Array.from({length:31},(_,i)=>{const x=c.o.days[i];return x?{d:x.d,w:CJ_W[x.w],k:x.w===6&&!x.hol?'sat':x.off?'sun':'',r:[x.code,...x.v.map(v=>v?+v.toFixed(2):''),'']}:null});
function cjSlHtml(c){const{L,D}=cjSlRows(c),z=v=>v?slN(Math.round(v)):'';return`<div class="sws-slip"><table class="sws-t"><colgroup>${'<col>'.repeat(13)}</colgroup>
  <tr><td colspan="9" rowspan="4" class="title">급 여 지 급 명 세 서</td><td class="k">근무지</td><td colspan="3">㈜에스비씨리니어</td></tr><tr><td class="k">부서명</td><td colspan="3">${esc(c.p.dept||'CNC')}</td></tr><tr><td class="k">성명</td><td colspan="3">${esc(c.p.nm)}</td></tr><tr><td class="k">기본시급</td><td colspan="3">${slN(c.W)}</td></tr>
  <tr><td colspan="9" class="ym">${cj.ym.slice(0,4)} 년  ${cj.ym.slice(5)}월</td><td class="k">급여지급일</td><td colspan="3">${cjSlDs(1)}</td></tr><tr><td colspan="13" class="sec">1. 실 지급액</td></tr>
  <tr><td colspan="3">지급합계</td><td colspan="3">공제합계</td><td colspan="3" class="k">실 수령액</td><td colspan="4" class="nb"></td></tr><tr><td colspan="3">${slN(c.pay)}</td><td colspan="3">${slN(Math.round(c.sum))}</td><td colspan="3" class="k">${slN(c.net)}</td><td colspan="4" class="nb"></td></tr>
  <tr><td colspan="13" class="sec">2. 지급내역</td></tr><tr><td colspan="6" class="k">지급항목</td><td colspan="7" class="k">공제항목</td></tr>
  ${L.map((x,i)=>`<tr class="it">${i<5?`<td colspan="2">${x[0]}</td><td colspan="2">${(+x[1]).toFixed(1)}</td><td colspan="2">${slN(Math.round(x[2]))}</td>`:`<td colspan="2">${esc(x[0])}</td><td colspan="4">${z(x[2])}</td>`}<td colspan="2">${esc(D[i][0])}</td>${i===4?`<td colspan="2" class="yel">${c.M.toFixed(1)}</td><td colspan="3" class="yel">${slN(Math.round(c.late))}</td>`:`<td colspan="5"${i===5?' class="yel"':''}>${z(D[i][1])}</td>`}</tr>`).join('')}
  </table>${smStrip(c,cjSlStrip(c))}<div class="sws-foot"><div><b>노고에 대단히 감사드립니다.</b><br>${cjSlDs()}</div><img src="erp-sign-logo.png" alt=""></div></div>`}
function cjSlTab(A){const M=+cj.ym.slice(5);if(!gbReady(CJ_CO,cj.ym)){const y=cj.ym;gbLoad(CJ_CO,y).then(()=>{if(cjIsTab()&&cj.ym===y)cjUi()});return`<div class="sws-card" id="cjSlCard"><div class="sws-h"><b>④ ${M}월 급여명세서</b></div><p class="py-help">가불(선지급)을 불러오는 중…</p></div>`}
  const L=A.map(cjSlip),who=L.some(c=>c.p.k===cjSlWho)?cjSlWho:'',todo=A.reduce((t,x)=>t+x.todo,0),z=v=>v?+v.toFixed(2):'',warn=[],nms=l=>l.map(c=>esc(c.p.nm)).join(', ');
  const inp=(c,k,auto,cls='')=>`<input class="cj-sl ${cls}" data-n="${esc(c.p.k)}" data-k="${k}" value="${smHas(c.s[k])?esc(/^(xl|ol)$/.test(k)?c.s[k]:slN(c.s[k])):''}" placeholder="${esc(auto===''||auto==null?'':typeof auto==='number'?slN(auto):auto)}">`;
  const seen=new Set(A.map(x=>swNorm(x.p.nm))),lost=[...new Set(gbData(CJ_CO,cj.ym).adv.map(x=>x.nm).filter(n=>n&&!seen.has(swNorm(n))))],f=(q,t)=>{const l=L.filter(q);if(l.length)warn.push(`${nms(l)} — ${t}`)};
  if(todo)warn.push(`위 ①에서 아직 안 고른 날이 ${todo}건 있어 그 날은 빠진 금액입니다.`);if(lost.length)warn.push(`가불에 넣었는데 이 명세서에 없는 이름: ${lost.map(esc).join(', ')}`);if(!cj.p.slW&&!DG_MINW[+cj.ym.slice(0,4)])warn.push(`${cj.ym.slice(0,4)}년 최저시급을 몰라 ${slN(cjSlWage())}원으로 계산했습니다. 아래 명세서 시급을 확인해 주세요.`);
  f(c=>c.o.AD&&!smHas(c.s.ad),'도급비에 전월소급이 있습니다. 명세서 소급분은 시급이 달라 직접 넣어 주세요.');f(c=>c.p.retire&&!smHas(c.s.lv),'이달 퇴사. 남은 연차수당이 있으면 넣어 주세요.');f(c=>c.ins&&!smHas(c.s.tax),'4대보험을 넣은 사람은 소득세가 3.3%가 아닙니다. 소득세를 직접 넣어 주세요.');f(c=>c.o.yc&&!smHas(c.s.I),'이달 연차를 썼습니다. 지난 파일에서 명세서 기본시간만 8~16시간 적게 준 달이 있으니 확인해 주세요.');f(c=>c.net<0,'공제가 지급보다 많습니다.');
  return`<div class="sws-card" id="cjSlCard"><div class="sws-h"><b>④ ${M}월 급여명세서</b> <span>시간은 위 도급비와 같고, 선지급은 왼쪽 「가불」에서 들어옵니다. 노란 칸의 회색 숫자는 자동 값이고, 다르면 직접 넣으세요.</span></div>
  ${warn.map(w=>`<p class="sws-warn">${w}</p>`).join('')}
  <div class="sws-scroll"><table class="sws-ded sm-t"><thead><tr><th rowspan="2">이름</th><th colspan="6">시간</th><th colspan="4">지급</th><th rowspan="2">지급합계</th><th colspan="12">공제</th><th rowspan="2">실 수령액</th></tr><tr><th>기본</th><th>연장</th><th>특근</th><th>특근<br>연장</th><th>심야</th><th>지각<br>조퇴</th><th>직책<br>수당</th><th>소급분</th><th>연차<br>수당</th><th>기타 지급<br>(이름·금액)</th><th>선지급</th>${CJ_SL_D.map(x=>`<th>${x[1]}</th>`).join('')}<th>기타 공제<br>(이름·금액)</th><th>소득세<br>3.3%</th><th>공제합계</th></tr></thead><tbody>${L.map(c=>`<tr><td class="l">${esc(c.p.nm)}</td><td class="in">${inp(c,'I',c.o.I)}</td>${[c.N,c.O,c.P,c.Q,c.M].map(v=>`<td>${z(v)}</td>`).join('')}<td>${c.pos?slN(c.pos):''}</td><td class="in">${inp(c,'ad','')}</td><td class="in">${inp(c,'lv','')}</td><td class="in two">${inp(c,'xl','이름','lab')}${inp(c,'xa','')}</td><td class="net">${slN(c.pay)}</td><td class="in">${inp(c,'adv',c.advA||'')}</td>${CJ_SL_D.map(x=>`<td class="in">${inp(c,x[0],'')}</td>`).join('')}<td class="in two">${inp(c,'ol','이름','lab')}${inp(c,'oa','')}</td><td class="in">${inp(c,'tax',c.taxA)}</td><td>${slN(Math.round(c.sum))}</td><td class="net">${slN(c.net)}</td></tr>`).join('')}</tbody></table></div>
  <div class="py-bar sws-bar2"><label>명세서 시급 <input class="dg-in" id="cjSlW" inputmode="numeric" style="width:80px" value="${cj.p.slW?slN(cj.p.slW):''}" placeholder="${slN(cjSlWage())}"></label><label>급여지급일 <input type="date" class="dg-in" id="cjSlPay" value="${esc(cjSlPay())}"></label><label>사람 <select id="cjSlWho"><option value="">전체 ${L.length}명</option>${L.map(c=>`<option value="${esc(c.p.k)}"${c.p.k===who?' selected':''}>${esc(c.p.nm)}</option>`).join('')}</select></label><span class="sws-sum">실 수령액 합계 <b>${slN(L.reduce((t,c)=>t+c.net,0))}</b></span><button type="button" class="ghost sm" id="cjSlPrint">인쇄 / PDF</button><button type="button" class="primary sm" id="cjSlXlsx">${M}월 급여명세서 엑셀 받기</button></div>
  <div class="sws-wrap" id="cjSlWrap">${L.filter(c=>!who||c.p.k===who).map(cjSlHtml).join('')}</div></div>`}
/* 엑셀: 원래 파일처럼 「청구내역(생산직)」 + 「명세표」, 명세표는 청구내역을 가리키는 같은 수식 (한 사람 34줄, A4 가로 한 장) */
async function cjSlExcel(){if(!window.ExcelJS)throw new Error('엑셀 기능을 불러오지 못했습니다.');const all=cjPeople().map(p=>cjSlip(cjMonth(p,cjPages()))),L=all.filter(c=>c.p.k===cjSlWho||!all.some(x=>x.p.k===cjSlWho)),wb=new ExcelJS.Workbook(),B=wb.addWorksheet('청구내역(생산직)',{views:[{state:'frozen',xSplit:3,ySplit:7}]}),ws=wb.addWorksheet('명세표',{views:[{showGridLines:false}]}),S="'청구내역(생산직)'!",M=+cj.ym.slice(5);
  const F=(sz=10,b=false)=>({name:'맑은 고딕',size:sz,bold:b}),T={style:'thin'},BX={left:T,right:T,top:T,bottom:T},CEN={horizontal:'center',vertical:'middle',wrapText:true},MON='#,##0',fill=c=>({type:'pattern',pattern:'solid',fgColor:{argb:c}}),f=(x,r)=>({formula:x,result:r});
  B.getCell('A3').value=`${M} 월 도급내역서`;B.getCell('A3').font=F(14,true);
  const H={A:'No',B:'부서명',C:'성명',D:'구별',E:'입사일',F:'퇴사일',G:'시급',H:'직책\n시급',I:'평일\n근로시간',J:'결근\n무휴',L:'년차',M:'지각\n조퇴',N:'연장\n조.식근',O:'휴일\n근로',P:'휴일\n연장수당',Q:'심야\n수당',T:'기본급',U:'년차수당',V:'지각공제',W:'연장/식근\n조출수당',X:'휴일\n근로수당',Y:'휴일연장\n수당',Z:'심야수당',AA:'직책수당',AD:'전월소급분',AE:'기타\n수당',AF:'직접비계'};
  Object.entries(H).forEach(([c,t])=>{const x=B.getCell(c+7);x.value=t;x.font=F(9,true);x.alignment=CEN;x.border=BX;x.fill=fill('FFFFFF99')});B.getRow(7).height=30;['K','R','S','AB','AC'].forEach(c=>B.getColumn(c).hidden=true);Object.keys(H).forEach(c=>B.getColumn(c).width=c==='A'?5:/^(T|U|V|W|X|Y|Z|A[A-F]|C|E|F)$/.test(c)?11:8);
  let logo=null;try{logo=wb.addImage({buffer:await(await fetch('erp-sign-logo.png')).arrayBuffer(),extension:'png'})}catch(e){}
  B.pageSetup={paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0};ws.pageSetup={paperSize:9,orientation:'landscape',scale:88,horizontalCentered:true,margins:{left:.4,right:.4,top:.3,bottom:.2,header:.1,footer:.1},printArea:`A1:M${L.length*34}`};ws.columns=Array.from({length:13},(_,k)=>({width:k===9?10:9}));
  const yy=d=>d?d.replace(/-/g,'.'):null,cols='ABCDEFGHIJKLM'.split('');let r0=1;
  L.forEach((c,i)=>{const q=8+i,W=c.W,put=(a,v,fmt)=>{const x=B.getCell(a+q);x.value=v;x.font=F(9);x.alignment={horizontal:'center',vertical:'middle'};if(fmt)x.numFmt=fmt};Object.keys(H).forEach(a=>B.getCell(a+q).border=BX);
    put('A',i+1);put('B',c.p.dept||'CNC');put('C',c.p.nm);put('D',c.p.sex||'남');put('E',yy(c.p.hire));put('F',yy(c.p.retire));put('G',W,MON);put('H',c.H||null,MON);put('I',c.I,'0.##');put('J',c.o.nn||null);put('L',c.o.yc||null);[['M',c.M],['N',c.N],['O',c.O],['P',c.P],['Q',c.Q]].forEach(([a,v])=>put(a,v||null,'0.0'));
    put('T',f(`G${q}*I${q}`,W*c.I),MON);put('U',c.lv||null,MON);put('V',f(`G${q}*-M${q}`,-W*c.M||0),MON);put('W',f(`G${q}*N${q}*1.5`,W*c.N*1.5),MON);put('X',f(`G${q}*O${q}*1.5`,W*c.O*1.5),MON);put('Y',f(`G${q}*P${q}*2`,W*c.P*2),MON);put('Z',f(`G${q}*Q${q}*0.5`,W*c.Q*.5),MON);
    put('AA',f(`ROUND((I${q}*H${q})+((N${q}+O${q})*1.5+(P${q})*2+(Q${q})*0.5)*H${q},-1)`,c.pos),MON);put('AD',c.ad||null,MON);put('AE',c.xa||null,MON);put('AF',f(`ROUND(SUM(T${q}:AE${q}),-1)`,xr(W*(c.I-c.M+c.N*1.5+c.O*1.5+c.P*2+c.Q*.5)+c.lv+c.pos+c.ad+c.xa,-1)),MON);
    const r=k=>r0+k-1,A=(col,k)=>col+r(k),mg=(a,k1,b,k2)=>ws.mergeCells(`${a}${r(k1)}:${b}${r(k2??k1)}`),P=(col,k,v,o={})=>{const x=ws.getCell(A(col,k));x.value=v===''||v==null?null:v;x.font=o.font||F();x.alignment={horizontal:o.left?'left':'center',vertical:'middle',shrinkToFit:!!o.sh};if(o.fmt)x.numFmt=o.fmt},box=(k1,k2,n=13)=>{for(let k=k1;k<=k2;k++)for(let z=0;z<n;z++)ws.getCell(A(cols[z],k)).border=BX},{D}=cjSlRows(c);
    for(let k=1;k<=34;k++)ws.getRow(r(k)).height=k===1?8:16.5;
    mg('A',2,'I',5);P('A',2,'급 여 지 급 명 세 서',{font:F(24,true)});[['근무지','㈜에스비씨리니어'],['부서명',f(S+'B'+q,c.p.dept||'CNC')],['성명',f(S+'C'+q,c.p.nm)],['기본시급',f(S+'G'+q,W)],['급여지급일',cjSlDs(1)]].forEach(([a,b],z)=>{P('J',2+z,a,{font:F(10,true),sh:1});mg('K',2+z,'M');P('K',2+z,b,{fmt:MON})});
    mg('A',6,'I');P('A',6,`${cj.ym.slice(0,4)} 년  ${cj.ym.slice(5)}월`,{font:F(12,true)});box(2,6);P('A',7,'1. 실 지급액',{font:F(10,true),left:1});[['A','C'],['D','F'],['G','I']].forEach(([a,b])=>{mg(a,8,b);mg(a,9,b)});P('A',8,'지급합계');P('D',8,'공제합계');P('G',8,'실 수령액',{font:F(10,true)});box(8,9,9);
    P('A',9,f(`ROUNDDOWN(SUM(${A('E',12)}:${A('F',16)},${A('C',17)},${A('C',18)},${A('C',19)},${A('C',20)}),-1)`,c.pay),{fmt:MON});P('D',9,f(`SUM(${A('I',12)}:${A('L',15)},${A('K',16)},${A('I',17)},${A('I',18)}:${A('L',18)},${A('I',20)}:${A('L',20)},${A('I',19)})`,c.sum),{fmt:MON});P('G',9,f(`ROUNDDOWN(SUM(${A('A',9)}-${A('D',9)}),-1)`,c.net),{fmt:MON,font:F(10,true)});
    P('A',10,'2. 지급내역',{font:F(10,true),left:1});mg('A',11,'F');mg('G',11,'M');P('A',11,'지급항목',{font:F(10,true)});P('G',11,'공제항목',{font:F(10,true)});
    [['기본급(H)','I','',c.I,1],['연장수당(H)','N','*1.5',c.N,1.5],['특근수당(H)','O','*1.5',c.O,1.5],['특근연장 수당(H)','P','*2',c.P,2],['심야수당(H)','Q','*0.5',c.Q,.5]].forEach(([l,b,m,v,x],z)=>{const k=12+z;mg('A',k,'B');mg('C',k,'D');mg('E',k,'F');P('A',k,l,{sh:1});P('C',k,f(S+b+q,v),{fmt:'0.0'});P('E',k,f(`${A('C',k)}*${A('K',5)}${m}`,v*W*x),{fmt:MON})});
    [[c.pos?'직책수당':'',c.pos?f(S+'AA'+q,c.pos):null],['소급분',c.ad?f(S+'AD'+q,c.ad):null],[c.lv?'연차수당':'',c.lv?f(S+'U'+q,c.lv):null],[c.xa?c.s.xl||'기타':'',c.xa?f(S+'AE'+q,c.xa):null]].forEach(([l,v],z)=>{const k=17+z;mg('A',k,'B');mg('C',k,'F');P('A',k,l,{sh:1});P('C',k,v,{fmt:MON})});
    D.forEach(([l,v],z)=>{const k=12+z;mg('G',k,'H');P('G',k,l,{sh:1});if(z===4){mg('I',k,'J');mg('K',k,'M');P('I',k,f(S+'M'+q,c.M),{fmt:'0.0'});P('K',k,f(`${A('I',k)}*${A('K',5)}`,c.late),{fmt:MON})}else{mg('I',k,'M');P('I',k,z===8&&!smHas(c.s.tax)?f(`ROUND(${A('A',9)}*0.033,-1)`,c.tax):v||null,{fmt:MON})}});box(11,20);['I','J','K','L','M'].forEach(z=>[16,17].forEach(k=>ws.getCell(A(z,k)).fill=fill('FFFFFF00')));
    try{const id=wb.addImage({base64:smStripPng(c,cjSlStrip(c)),extension:'png'});ws.addImage(id,{tl:{col:0,row:r(21)-1+.2},br:{col:13,row:r(30)-1}})}catch(e){}
    mg('D',31,'H');P('D',31,'노고에 대단히 감사드립니다.',{font:F(11,true)});mg('D',32,'H');P('D',32,cjSlDs());if(logo!=null)ws.addImage(logo,{tl:{col:8.6,row:r(31)-1},ext:{width:70,height:68}});
    if(i<L.length-1)ws.getRow(r(34)).addPageBreak();r0+=34});
  wb.views=[{activeTab:1}];smDown(await wb.xlsx.writeBuffer(),`에스비씨리니어 ${String(M).padStart(2,'0')}월 급여명세서${L.length<all.length?'_'+L[0].p.nm:''}.xlsx`)}
$('cjView').addEventListener('change',e=>{const t=e.target,n=v=>{const x=v.trim().replace(/,/g,'');return!x?'':isFinite(+x)?+x:null};if(!cj.T)return;
  if(t.id==='cjSlWho'){cjSlWho=t.value;cjUi();return}
  if(t.id==='cjSlPay')cj.p.slPay=t.value;else if(t.id==='cjSlW'){const v=n(t.value);if(v===null)alert('숫자로 넣어 주세요.');else cj.p.slW=v}
  else if(t.classList.contains('cj-sl')){const A=cj.p.sl=cj.p.sl||{},s=A[t.dataset.n]=A[t.dataset.n]||{},k=t.dataset.k;if(/^(xl|ol)$/.test(k)){if(t.value.trim())s[k]=t.value.trim();else delete s[k]}else{const v=n(t.value);if(v===null)alert('숫자로 넣어 주세요.');else if(v==='')delete s[k];else s[k]=v}}
  else return;cjUi();cjTouch()});
$('cjView').addEventListener('click',async e=>{const t=e.target.closest('button');if(!t||!cj.T)return;
  if(t.id==='cjSlXlsx'){t.disabled=true;try{await cjSlExcel()}catch(er){alert('엑셀을 만들지 못했습니다: '+(er.message||er))}finally{t.disabled=false}}
  if(t.id==='cjSlPrint')slipPrint($('cjSlWrap'),`에스비씨리니어 ${cj.ym.slice(5)}월 급여명세서${slipWho($('cjSlWho'))}`)});

// v267: 직원 상세 「협력사 인원현황」 네 칸(대한전선만) — 인원현황 창과 같은 자료
let empJobLoad=async()=>{},empJobSave=async()=>{};
// ===== v261: 대한전선 직원 목록 「협력사 인원현황」 — 사용자가 준 「대한전선 협력사 인원현황.xlsx」에서 사람 줄만 비운 틀(public/tpl/daehan-roster.xlsx)에 재직자를 채움.
// 틀 5줄 = 노란 칸(출생년도·국적·만 나이) 줄, 20줄 = 주황 칸 줄. 사람 수만큼 그 줄 모양을 복사해 넣음. 만 나이는 원래 파일 수식 그대로(올해 − 출생년도).
// v267(사용자 12-28): 전에 만든 파일을 따라가지 않고 직원정보만으로 만듦. 직원 표에 없는 네 칸(업무내용·파트·근무형태·국적)은 직원 상세(대한전선만)에서 적고
// erp_pay_months site '인원현황·대한전선' 한 줄에 둠(DB 변경 없음). data = {p:{직원 id:{nat,part,pd(그때 ERP 부서),shift,job,off,okp}}, x:{id:파일에서 따로 넣은 사람}}
// v269(사용자 12-28): f = 전 파일 내용 {name,at,rows}. 파일을 넣거나 엑셀을 받으면 저절로 저장, 창을 열면 저절로 불러와 비교. 엑셀 만들 때는 쓰지 않음
// v269: x = 대한전선 재직자 명단에 없는데 넣는 사람(사용자 12-28). {ref:1}이면 그 id의 ERP 직원정보(퇴사자·다른 회사), 아니면 파일에 있던 칸 값 그대로. or=파일에서 주황 줄
(()=>{
  const SITE='대한전선',KEY='인원현황·대한전선',KEY_YM='2000-01',COLS=[['nat','국적'],['part','파트'],['shift','근무형태'],['job','업무내용']];
  let M={p:{},x:{}},ready=false,timer=null,F=null; // F = 지금 견주는 전 파일(M.f에서 저절로 불러옴)
  const nk=v=>String(v||'').replace(/\s+/g,''),dept=e=>String(e.department||'').trim(),isX=e=>!!M.x[e.id]&&(!!e._x||siteOf(e)!==SITE||isTerminated(e)),isPack=e=>deptParent(SITE,isX(e)?val(e,'part'):dept(e))==='포장';
  const msg=(t,bad)=>{const m=$('drMsg');m.textContent=t||'';m.classList.toggle('bad',!!bad)};
  const people=()=>employees.filter(e=>siteOf(e)===SITE&&!isTerminated(e));
  const yearOf=v=>(String(v||'').match(/\d{4}/)||[''])[0];
  const extras=()=>{const L=people();return Object.entries(M.x).map(([id,x])=>{if(x.ref)return employees.find(e=>String(e.id)===id);const f=String(x.F||'').match(/\d+/g)||[];return {id,name:x.B,department:'',site:SITE,hire_date:yearOf(x.E)&&f.length>1?`${yearOf(x.E)}-${f[0].padStart(2,'0')}-${f[1].padStart(2,'0')}`:'',_x:x}})
    .filter(e=>e&&isX(e)&&!L.some(o=>nk(o.name)===nk(e.name)&&String(birth(o))===(e._x?yearOf(e._x.C):String(birth(e)))))}; // 나중에 재직자로 등록되면 그쪽만
  const notYet=e=>String(e.hire_date||'').slice(0,10)>localDateKey(today());
  const isOff=e=>M.p[e.id]?.off??notYet(e);
  const val=(e,k)=>{const x=M.p[e.id]||{};
    if(k==='nat')return x.nat??(e._x||isForeign(e)?'':'대한민국');           // 외국인은 ERP에 나라 이름이 없어 비움
    if(k==='part')return x.part!==undefined&&x.pd===dept(e)?x.part:dept(e); // ERP 부서가 바뀌면 새 부서
    if(k==='shift')return x.shift??'주간';                              // 받은 파일은 모두 주간
    return x.job??''};
  const orange=e=>isX(e)&&!!M.x[e.id].or,color=e=>isPack(e)||orange(e)?'o':'y';
  /* 순서: 출하 → 매니저·사무 → 포장, 그 안에서 입사일순 */
  const grp=e=>isPack(e)?2:isManager(e)||orange(e)?1:0;
  const ordered=()=>[...people(),...extras()].sort((a,b)=>grp(a)-grp(b)||String(a.hire_date||'9999').localeCompare(String(b.hire_date||'9999'))||String(a.name).localeCompare(String(b.name),'ko'));
  const birth=e=>{const d=digitsOf(e.resident_no),c=+d[6];if(d.length<7)return '';return ([1,2,5,6].includes(c)?1900:[3,4,7,8].includes(c)?2000:1800)+ +d.slice(0,2)};
  const phone=e=>{const s=String(e.phone||'').trim(),d=digitsOf(s);return /^01\d{9}$/.test(d)?`${d.slice(0,3)}-${d.slice(3,7)}-${d.slice(7)}`:s};
  const dormOf=e=>!!(e.uses_dorm||dormAddressOf(e));
  function rowOf(e){if(e._x){const x=e._x,y=yearOf(x.C);return {B:x.B,C:y?y+'년':'',D:val(e,'nat'),E:x.E||'',F:x.F||'',G:y?today().getFullYear()-y+'세':'',H:x.H||'',I:x.I||'',J:x.J||'',K:x.K||'',L:val(e,'part'),M:val(e,'shift'),N:val(e,'job')}}
    const h=/^(\d{4})-(\d{2})-(\d{2})/.exec(e.hire_date||''),b=birth(e),dm=dormOf(e);
    return {B:e.name||'',C:b?b+'년':'',D:val(e,'nat'),E:h?h[1]+'년':'',F:h?`${h[2]}월 ${h[3]}일`:'',G:b?today().getFullYear()-b+'세':'',H:phone(e),I:dm?'ㅇ':'',J:dm?'':'ㅇ',K:String((dm&&dormAddressOf(e))||e.address||'').trim(),L:val(e,'part'),M:val(e,'shift'),N:val(e,'job')}}
  /* ERP 부서와 인원현황 파트가 다른 사람 (「그대로 두기」 누른 조합은 다시 안 보임) */
  const deptDiff=()=>ordered().filter(e=>!isX(e)&&!isOff(e)&&nk(val(e,'part'))!==nk(dept(e))&&M.p[e.id]?.okp!==dept(e)+'|'+val(e,'part'));
  const LACK={C:'주민번호',F:'입사일',H:'전화번호',K:'주소'};

  async function load(){ready=false;try{const {data,error}=await sb.from('erp_pay_months').select('data').eq('site',KEY).eq('ym',KEY_YM).maybeSingle();if(error)throw error;const d=data?.data||{};M={p:d.p||{},x:d.x||{},...(d.f?.rows?{f:d.f}:{})};ready=true;msg('')}
    catch(e){msg('기억해 둔 내용을 못 불러왔습니다. 받기는 되지만 여기서 고친 것은 저장되지 않습니다.',true)}}
  async function flush(){clearTimeout(timer);if(!timer||!ready)return;timer=null;
    try{const {error}=await sb.from('erp_pay_months').upsert({site:KEY,ym:KEY_YM,data:M,saved_by:myAccount?.name||null,saved_at:new Date().toISOString()},{onConflict:'site,ym'});if(error)throw error;msg('저장됨')}
    catch(e){msg('저장 못 함: '+(e.message||e),true)}}
  function touch(){if(!ready)return;clearTimeout(timer);msg('저장 중…');timer=setTimeout(flush,700)}
  const rec=e=>M.p[e.id]=M.p[e.id]||{};
  function put(e,k,v){const x=rec(e);x[k]=String(v||'').trim();if(k==='part')x.pd=dept(e)}

  /* 전 파일을 읽은 뒤: 명단에 없는 이름(넣기 단추)과 직원정보가 파일과 다른 곳을 접지 않고 모두 보여 줌. 그릴 때마다 다시 비교 */
  const FC=[['C','출생년도'],['E','입사년도'],['F','입사일'],['H','전화번호'],['K','주소']],homeOf=r=>r.I?'숙소':'자가';
  const sameName=nm=>employees.filter(e=>nk(e.name)===nk(nm));
  function whyGone(r){const c=sameName(r.v.B);if(!c.length)return 'ERP 직원 목록에 없음';return c.map(e=>isTerminated(e)?`ERP에 퇴사자로 있음${e.termination_date?` (${fmtDate(e.termination_date)})`:''}`:siteOf(e)!==SITE?`ERP에 ${siteOf(e)||'다른 회사'} 직원으로 있음`:'같은 이름이 있어 누구인지 못 정함').join(', ')}
  function fileNote(){if(!F)return '';const P=people(),X=extras(),gone=F.rows.map((r,i)=>({r,i})).filter(({r})=>!r.id&&!X.some(e=>nk(e.name)===nk(r.v.B))),ids=new Set(F.rows.map(r=>r.id)),add=P.filter(e=>!ids.has(e.id)).map(e=>e.name);
    const diff=F.rows.map(r=>{const e=r.id&&P.find(x=>x.id===r.id);if(!e)return null;const n=rowOf(e),d=FC.filter(([c])=>nk(r.v[c])!==nk(n[c])).map(([c,t])=>[t,r.v[c],n[c]]);if(homeOf(r.v)!==homeOf(n))d.push(['거주지',homeOf(r.v),homeOf(n)]);return d.length?{e,d}:null}).filter(Boolean);
    return `<b>전 파일: ${esc(F.name)}</b><br>${esc(fmtDate(F.at))} 저장 · ${F.rows.length}명${F.kept?` · 빈칸 ${F.filled}곳 채움`:''}${F.kept?.length?`<br>여기 적어 둔 값과 파일이 달라 그대로 둔 곳: ${F.kept.join(', ')}`:''}${add.length?`<br>파일에 없는 ERP 재직자: ${esc(add.join(', '))} — 빼려면 체크를 끄세요`:''}`
      +(gone.length?`<div class="dr-sec"><b>대한전선 재직자 명단에 없는 사람 ${gone.length}명</b> — 엑셀에 나오게 하려면 추가하세요</div>${gone.map(({r,i})=>`<div class="dr-diff"><b>${esc(r.v.B)}</b> ${esc(whyGone(r))}<div class="dr-fix"><button type="button" data-dr-add="${i}">명단에 추가</button></div></div>`).join('')}`:'')
      +(diff.length?`<div class="dr-sec"><b>직원정보가 파일과 다른 사람 ${diff.length}명</b> — 엑셀은 직원정보대로 나옵니다</div>${diff.map(({e,d})=>`<div class="dr-diff"><b>${esc(e.name)}</b>${d.map(([t,a,b])=>`<br>${t}: 파일 「${esc(a||'빈칸')}」 / 직원정보 「${esc(b||'빈칸')}」`).join('')}<div class="dr-fix"><button type="button" data-dr-emp="${esc(e.id)}">직원정보 열어 고치기</button></div></div>`).join('')}`:'<br>직원정보는 파일과 모두 같습니다')}
  /* 명단에 없는 사람 넣기: 같은 이름·출생년도의 ERP 직원(퇴사자·다른 회사)이 한 명이면 그 직원정보로, 아니면 파일 값으로 */
  /* 전 파일 줄 ↔ 재직자 짝짓기: 이름, 같은 이름이 여럿이면 전화번호까지 */
  function link(rows){const L=people(),used=new Set();rows.forEach(r=>{let c=L.filter(e=>nk(e.name)===nk(r.v.B)&&!used.has(e));if(c.length>1)c=c.filter(e=>digitsOf(e.phone)===digitsOf(r.v.H));r.id=c.length===1?c[0].id:undefined;if(r.id)used.add(c[0])});return used}
  const recall=()=>{F=M.f?{name:M.f.name,at:M.f.at,rows:M.f.rows.map(r=>({v:{...r.v},or:!!r.or}))}:null;if(F)link(F.rows)};
  const keep=(name,rows)=>{M.f={name,at:localDateKey(today()),rows:rows.map(r=>({v:r.v,or:r.or?1:0}))}};
  function addGone(r){const y=yearOf(r.v.C),c=sameName(r.v.B).filter(e=>y&&String(birth(e))===y),id=c.length===1?String(c[0].id):'x'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
    M.x[id]=c.length===1?{ref:1}:Object.fromEntries('BCEFHIJK'.split('').map(k=>[k,r.v[k]]));if(r.or)M.x[id].or=1;
    const o=M.p[id]={...M.p[id],off:false,pd:c.length===1?dept(c[0]):''};[['nat','D'],['part','L'],['shift','M'],['job','N']].forEach(([k,cl])=>{if(r.v[cl])o[k]=r.v[cl]})}

  function draw(){const L=ordered(),n=L.filter(e=>!isOff(e)).length;
    $('drBody').innerHTML=L.map(e=>{const off=isOff(e),r=rowOf(e),lack=Object.keys(LACK).filter(k=>!r[k]).map(k=>LACK[k]);
      return `<tr class="${off?'off':''}"><td><input type="checkbox" data-dr-on="${esc(e.id)}" ${off?'':'checked'} aria-label="${esc(e.name)} 넣기"></td><td class="nm">${esc(e.name||'')}<small>${isX(e)?'':esc(dept(e))}${isX(e)?'따로 추가':notYet(e)?' · 입사 예정':''}${lack.length?` · <b>${esc(lack.join('·'))} 없음</b>`:''}</small>${isX(e)?`<button type="button" class="dr-del" data-dr-del="${esc(e.id)}">명단에서 빼기</button>`:''}</td>${COLS.map(([k,t])=>{const v=val(e,k);return `<td><input data-dr="${esc(e.id)}" data-k="${k}" list="drl_${k}" value="${esc(v)}" class="${v||off?'':'need'}" aria-label="${esc(e.name)} ${t}"></td>`}).join('')}</tr>`}).join('')||'<tr><td colspan="6">재직자가 없습니다.</td></tr>';
    $('drLists').innerHTML=COLS.map(([k])=>`<datalist id="drl_${k}">${[...new Set(L.map(e=>val(e,k)).filter(Boolean))].map(v=>`<option value="${esc(v)}">`).join('')}</datalist>`).join('');
    const need=L.filter(e=>!isOff(e)&&COLS.some(([k])=>!val(e,k))).length;
    $('drSum').textContent=`${n}명${need?` · 빈칸 있는 사람 ${need}명(노란 칸)`:''}`;$('drGo').disabled=!n;
    const P=deptDiff();$('drNote').innerHTML=fileNote()
      +(P.length?`<details open><summary><b>ERP 부서와 파트가 다른 사람 ${P.length}명</b> — 맞는 쪽을 눌러 고치세요</summary>${P.map(e=>{const a=dept(e),b=String(val(e,'part')).trim();return `<div class="dr-diff"><b>${esc(e.name)}</b> ERP 부서 「${esc(a||'빈칸')}」 / 파트 「${esc(b||'빈칸')}」<div class="dr-fix">${a?`<button type="button" data-dr-fix="part" data-id="${esc(e.id)}">파트를 ${esc(a)}(으)로</button>`:''}${b?`<button type="button" data-dr-fix="dept" data-id="${esc(e.id)}">ERP 부서를 ${esc(b)}(으)로</button>`:''}<button type="button" data-dr-fix="ok" data-id="${esc(e.id)}">그대로 두기</button></div></div>`}).join('')}</details>`:'')}
  async function open(){$('drBody').innerHTML='';show($('drModal'));msg('불러오는 중…');await load();recall();draw()}
  async function close(){await flush();show($('drModal'),false)}

  /* 전에 만든 파일에서 빈칸(업무내용·근무형태·국적)만 채움. 나머지 칸은 직원정보와 비교해 보여 주기만 함(fileNote) */
  async function readFile(f){await pyZipLib();const zip=await JSZip.loadAsync(await f.arrayBuffer()),{path}=await swPaths(zip),sn=Object.keys(path).find(n=>/인원\s*현황/.test(n))||Object.keys(path)[0];
    const raw=await zip.file(path[sn]).async('string'),x=new PyXS(raw),sst=pySst(await zip.file('xl/sharedStrings.xml')?.async('string')),V=ref=>String(swCellV(x,ref,sst)??'').trim();
    let hd=0;for(const n of x.rows.keys())if(nk(V('B'+n))==='이름'){hd=n;break}
    if(!hd||nk(V('N'+(hd+1)))!=='업무내용')throw new Error('인원현황 양식이 아닙니다 (「이름」「업무내용」 칸을 못 찾음)');
    const rows=[],kept=[],style=n=>(raw.match(new RegExp(`<c r="C${n}"[^>]*? s="(\\d+)"`))||[])[1];let filled=0;
    for(const n of [...x.rows.keys()].sort((a,b)=>a-b))if(n>hd+1&&V('B'+n))rows.push({n,v:Object.fromEntries('BCDEFHIJKLMN'.split('').map(c=>[c,V(c+n)]))});
    const used=link(rows);
    if(!used.size)throw new Error('파일에서 대한전선 재직자 이름을 찾지 못했습니다');
    const packS=new Set(rows.filter(r=>/^(포장|마킹)/.test(r.v.L)).map(r=>style(r.n)));rows.forEach(r=>r.or=!!style(r.n)&&packS.has(style(r.n))); // 포장 줄과 같은 칸 모양 = 주황
    rows.forEach(({id,v})=>{const e=id&&people().find(x=>x.id===id);if(!e)return;const o=rec(e);
      [['nat','D'],['part','L'],['shift','M'],['job','N']].forEach(([k,cl])=>{const w=v[cl];if(!w)return;const has=k==='part'?o.part&&o.pd===dept(e):o[k];if(has){if(nk(o[k])!==nk(w))kept.push(`${esc(v.B)} ${COLS.find(c=>c[0]===k)[1]}: 지금 「${esc(o[k])}」 / 파일 「${esc(w)}」`);return}if(k==='part'){if(nk(w)!==nk(dept(e))){o.part=w;o.pd=dept(e)}return}filled++;o[k]=w})});
    keep(f.name,rows);F={name:f.name,at:M.f.at,rows,filled,kept};touch();draw()}

  async function build(){await pyZipLib();const L=ordered().filter(e=>!isOff(e)),res=await fetch('tpl/daehan-roster.xlsx?v=erp261');if(!res.ok)throw new Error('인원현황 틀 파일을 불러오지 못했습니다. 새로고침 후 다시 해 주세요.');
    const zip=await JSZip.loadAsync(await res.arrayBuffer()),SP='xl/worksheets/sheet1.xml';let x=await zip.file(SP).async('string');
    const cut=n=>x.match(new RegExp(`<row r="${n}"[\\s\\S]*?</row>`))[0],ty=cut(5),to=cut(20),last=4+L.length;
    const co=ty.match(/<c r="A5"[\s\S]*?<\/c>/)[0],A=(n,i)=>i===0?co.replace('r="A5"',`r="A${n}"`):`<c r="A${n}" s="${i===L.length-1?16:15}"/>`;
    const lines=L.map((e,i)=>{const n=5+i,r=rowOf(e);let t=(color(e)==='o'?to:ty).replace(/<c r="A\d+"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/,()=>A(n,i)).replace(/ r="([A-Z]*)(?:5|20)"/g,(m,c)=>` r="${c}${n}"`);
      Object.entries(r).forEach(([c,v])=>{if(v==='')return;const re=new RegExp(`<c r="${c}${n}"( s="\\d+")/>`);
        t=t.replace(re,(m,s)=>c==='G'?`<c r="G${n}"${s} t="str"><f>YEAR(TODAY())-VALUE(SUBSTITUTE(C${n},"년",""))&amp;"세"</f><v>${apfXml(v)}</v></c>`:`<c r="${c}${n}"${s} t="inlineStr"><is><t xml:space="preserve">${apfXml(v)}</t></is></c>`)});return t}).join('');
    /* 5~30줄(사람)을 새 줄로 바꾸고, 그 아래 빈 줄은 사람 수만큼 밀거나 당김 */
    const sh=last-30,i4=x.indexOf('</row>',x.indexOf('<row r="4"'))+6,i31=x.indexOf('<row r="31"'),iEnd=x.indexOf('</sheetData>');
    const tail=x.slice(i31,iEnd).replace(/<(row|c) r="([A-Z]*)(\d+)"/g,(m,t,c,n)=>`<${t} r="${c}${+n+sh}"`);
    x=x.slice(0,i4)+lines+tail+x.slice(iEnd);
    x=x.replace(/<dimension ref="[^"]*"\/>/,`<dimension ref="A1:N${42+sh}"/>`);
    x=L.length>1?x.replace('ref="A5:A30"',`ref="A5:A${last}"`):x.replace('<mergeCell ref="A5:A30"/>','').replace('<mergeCells count="11">','<mergeCells count="10">');
    zip.file(SP,x);return zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})}

  /* 직원 상세의 네 칸: 저장할 때 최신 자료를 다시 읽어 그 사람의 바뀐 칸만 바꿈 */
  const JF={empJob:'job',empPart:'part',empShift:'shift',empNat:'nat'};let jobOrig=null,jobSeq=0;
  const getAll=async()=>{const {data,error}=await sb.from('erp_pay_months').select('data').eq('site',KEY).eq('ym',KEY_YM).maybeSingle();if(error)throw error;const d=data?.data||{};return {...d,p:d.p||{}}};
  const jobShow=()=>show($('empJobBox'),$('site').value===SITE);
  const jobNote=t=>{$('empJobNote').textContent=t;show($('empJobNote'),!!t)};
  empJobLoad=async id=>{const q=++jobSeq,ids=Object.keys(JF);jobOrig=null;ids.forEach(i=>{$(i).value='';$(i).disabled=true});jobNote('');jobShow();
    try{const d=await getAll();if(q!==jobSeq)return;const e=employees.find(x=>x.id===id),x=d.p[id]||{};jobOrig={};
      ids.forEach(i=>{const k=JF[i];jobOrig[k]=k==='part'&&(!e||x.pd!==dept(e))?'':String(x[k]||'').trim();$(i).value=jobOrig[k];$(i).disabled=false});
      Object.entries(JF).forEach(([i,k])=>$(i+'Options').innerHTML=[...new Set(Object.values(d.p).map(x=>String(x[k]||'').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko')).map(v=>`<option value="${esc(v)}">`).join(''))}
    catch(e){if(q===jobSeq)jobNote('불러오지 못해 이 네 칸은 저장되지 않습니다. 창을 닫았다가 다시 열어 주세요.')}};
  empJobSave=async(id,site)=>{if(site!==SITE||!jobOrig)return;const ch=Object.entries(JF).filter(([i,k])=>$(i).value.trim()!==jobOrig[k]);if(!ch.length)return;
    try{const d=await getAll(),x=d.p[id]=d.p[id]||{};ch.forEach(([i,k])=>{const v=$(i).value.trim();if(v){x[k]=v;if(k==='part')x.pd=$('department').value.trim()}else{delete x[k];if(k==='part')delete x.pd}});
      const {error}=await sb.from('erp_pay_months').upsert({site:KEY,ym:KEY_YM,data:d,saved_by:myAccount?.name||null,saved_at:new Date().toISOString()},{onConflict:'site,ym'});if(error)throw error}
    catch(e){alert('직원정보는 저장됐지만 인원현황 칸(업무내용 등)은 저장하지 못했습니다: '+(e.message||e))}};
  $('site').addEventListener('change',jobShow);

  $('dhRosterBtn').onclick=open;$('drClose').onclick=$('drCancel').onclick=close;
  $('drPick').onclick=()=>{$('drFile').value='';$('drFile').click()};
  $('drFile').onchange=async ev=>{const f=ev.target.files[0];if(!f)return;try{await readFile(f)}catch(e){alert('파일을 읽지 못했습니다: '+(e.message||e))}};
  $('drBody').onchange=ev=>{const t=ev.target,id=t.dataset.drOn||t.dataset.dr,e=ordered().find(x=>String(x.id)===id);if(!e)return;if(t.dataset.drOn)rec(e).off=!t.checked;else put(e,t.dataset.k,t.value);touch();draw()};
  $('drBody').onclick=ev=>{const b=ev.target.closest('[data-dr-del]');if(!b)return;delete M.x[b.dataset.drDel];delete M.p[b.dataset.drDel];touch();draw()};
  $('drNote').onclick=async ev=>{const g=ev.target.closest('[data-dr-add]'),m=ev.target.closest('[data-dr-emp]');
    if(g){addGone(F.rows[+g.dataset.drAdd]);touch();draw();return}
    if(m){const e=employees.find(x=>String(x.id)===m.dataset.drEmp);await close();if(e)openEdit(e.id);return}
    const b=ev.target.closest('[data-dr-fix]');if(!b)return;const e=employees.find(x=>String(x.id)===b.dataset.id);if(!e)return;const x=rec(e),v=String(val(e,'part')).trim();
    if(b.dataset.drFix==='part'){delete x.part;delete x.pd}
    else if(b.dataset.drFix==='ok')x.okp=dept(e)+'|'+val(e,'part');
    else{if(!confirm(`${e.name}님의 ERP 부서를 「${dept(e)||'빈칸'}」에서 「${v}」(으)로 바꿀까요?\n직원 목록 묶음과 근태표 반 나누기도 이 부서를 따라갑니다.`))return;b.disabled=true;
      const {data,error}=await sb.from(EMP_TABLE).update({department:v}).eq('id',e.id).select('id');if(error||!data?.length){alert('ERP 부서를 바꾸지 못했습니다: '+(error?.message||'권한이 없습니다'));b.disabled=false;return}
      e.department=v;delete x.part;delete x.pd;render()}
    touch();draw()};
  $('drGo').onclick=async()=>{const no=ordered().filter(e=>!isOff(e)&&COLS.some(([k])=>!val(e,k))).map(e=>e.name);if(no.length&&!confirm(`업무내용이나 국적이 빈 사람이 ${no.length}명 있습니다.\n${no.slice(0,8).join(', ')}${no.length>8?' …':''}\n\n빈칸인 채로 받을까요?`))return;
    const b=$('drGo');b.disabled=true;try{await flush();const name=`대한전선 협력사 인원현황_${localDateKey(today()).replace(/-/g,'')}.xlsx`,rows=ordered().filter(e=>!isOff(e)).map(e=>{const {G,...v}=rowOf(e);return {v,or:color(e)==='o'}});
      apfSave([{blob:await build(),name}]);keep(name,rows);recall();touch();draw();await flush()}catch(e){alert('인원현황 만들기 실패: '+(e.message||e))}finally{b.disabled=false}};
})();
})();
