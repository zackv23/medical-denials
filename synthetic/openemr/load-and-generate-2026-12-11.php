<?php
// Loads synthetic CMS-1500 claims into a LOCAL test OpenEMR 7.0.3 (Docker, made-up data only) and asks
// OpenEMR's own 837P generator (OpenEMR\Billing\X125010837P) to build each claim. Records the 837 text
// and OpenEMR's "***" validation log so they can be compared with the claim checker.
// Run inside the openemr container:  php load-and-generate-2026-12-11.php sample.json out.json
$_GET['site'] = 'default';
$ignoreAuth = true;
require_once '/var/www/localhost/htdocs/openemr/interface/globals.php';
use OpenEMR\Billing\X125010837P;

[$_, $in, $outFile] = $argv;
$claims = json_decode(file_get_contents($in), true);
$q = fn($sql, $b = []) => sqlStatementNoLog($sql, $b);
$ins = fn($sql, $b = []) => sqlInsert($sql, $b);

// Start from a clean test database each run (only the made-up rows this script writes).
foreach (["DELETE FROM billing WHERE pid >= 1000", "DELETE FROM forms WHERE pid >= 1000", "DELETE FROM form_encounter WHERE pid >= 1000",
  "DELETE FROM insurance_data WHERE pid >= 1000", "DELETE FROM patient_data WHERE pid >= 1000", "DELETE FROM users WHERE username LIKE 'syn%'",
  "DELETE FROM facility WHERE name LIKE '%(TEST)%' OR facility_npi LIKE '9%'", "DELETE FROM insurance_companies", "DELETE FROM addresses", "DELETE FROM x12_partners"] as $sql) $q($sql);
// one test clearinghouse partner, ISA15 = T
$partner = generate_id();
$q("INSERT INTO x12_partners (id,name,id_number,x12_sender_id,x12_receiver_id,processing_format,x12_isa01,x12_isa02,x12_isa03,x12_isa04,x12_isa05,x12_isa07,x12_isa14,x12_isa15,x12_gs02,x12_gs03,x12_submitter_id,x12_submitter_name)
  VALUES ($partner,'TEST CLEARINGHOUSE','TESTCH','TESTSUB01','TESTRCV01','standard','00','          ','00','          ','ZZ','ZZ','0','T','TESTSUB01','TESTRCV01','TESTSUB01','SYNTHETIC TEST SUBMITTER')");
$inscos = []; $facs = []; $provs = [];
$results = [];
foreach ($claims as $n => $c) {
  $p = $c['payer'];
  if (!isset($inscos[$p['payer_id']])) {
    $id = generate_id();
    $q("INSERT INTO insurance_companies (id,name,cms_id,ins_type_code,x12_default_partner_id,x12_receiver_id) VALUES (?,?,?,?,?,?)",
      [$id, $p['name'], $p['payer_id'], $p['type'] === 'medicare' ? 2 : ($p['type'] === 'medicaid' ? 3 : 1), $partner, 'TESTRCV01']);
    $q("INSERT INTO addresses (id,line1,city,state,zip,foreign_id) VALUES (?,'100 Test Payer Way','Phoenix','AZ','85004',?)", [generate_id(), $id]);
    $inscos[$p['payer_id']] = $id;
  }
  $bp = $c['billing_provider'];
  if (!isset($facs[$bp['npi']])) {
    $facs[$bp['npi']] = $ins("INSERT INTO facility (name,phone,street,city,state,postal_code,country_code,federal_ein,service_location,billing_location,accepts_assignment,pos_code,facility_npi,facility_taxonomy,tax_id_type,attn) VALUES (?,?,?,?,?,?,'US',?,1,1,1,?,?,?,'EI','TEST BILLING CONTACT')",
      [$bp['name'], $bp['phone'], $bp['address']['line1'], $bp['address']['city'], $bp['address']['state'], $bp['address']['zip'], $bp['tax_id'], $c['claim_info']['place_of_service'], $bp['npi'], $bp['taxonomy']]);
  }
  $rp = $c['rendering_provider'];
  $pk = $rp['last'] . $rp['npi'];
  if (!isset($provs[$pk])) {
    $provs[$pk] = $ins("INSERT INTO users (username,password,authorized,fname,lname,npi,taxonomy,active,facility_id,billname) VALUES (?, 'NoLogin', 1, ?, ?, ?, ?, 1, ?, ?)",
      ['syn' . $n . substr($rp['npi'], -4), $rp['first'], $rp['last'], $rp['npi'], $rp['taxonomy'], $facs[$bp['npi']], $rp['last']]);
  }
  $pt = $c['patient']; $s = $c['subscriber'];
  $pid = 1000 + $n;
  $ins("INSERT INTO patient_data (pid,pubpid,fname,lname,mname,DOB,sex,street,city,state,postal_code,date,regdate) VALUES (?,?,?,?,?,?,?,?,?,?,?,NOW(),NOW())",
    [$pid, $pt['account_number'], $pt['first'], $pt['last'], $pt['middle_initial'], $pt['dob'], $pt['sex'] === 'F' ? 'Female' : 'Male', $pt['address']['line1'], $pt['address']['city'], $pt['address']['state'], $pt['address']['zip']]);
  $dos = $c['lines'][0]['dos_from'];
  $ins("INSERT INTO insurance_data (type,provider,plan_name,policy_number,group_number,subscriber_lname,subscriber_fname,subscriber_relationship,subscriber_DOB,subscriber_street,subscriber_postal_code,subscriber_city,subscriber_state,subscriber_sex,date,pid,accept_assignment)
    VALUES ('primary',?,?,?,?,?,?,?,?,?,?,?,?,?,'2020-01-01',?,'TRUE')",
    [$inscos[$p['payer_id']], $p['plan_name'], $s['member_id'], $s['group_number'], $s['last'], $s['first'], $s['relationship'], $s['dob'], $pt['address']['line1'], $pt['address']['zip'], $pt['address']['city'], $pt['address']['state'], $s['sex'] === 'F' ? 'Female' : 'Male', $pid]);
  $enc = 5000 + $n;
  $feId = $ins("INSERT INTO form_encounter (date,reason,facility,facility_id,pid,encounter,onset_date,provider_id,billing_facility,pos_code,pc_catid) VALUES (?,?,?,?,?,?,?,?,?,?,5)",
    [$dos, 'Synthetic test visit', $bp['name'], $facs[$bp['npi']], $pid, $enc, $c['claim_info']['onset_date'], $provs[$pk], $facs[$bp['npi']], $c['claim_info']['place_of_service']]);
  $ins("INSERT INTO forms (date,encounter,form_name,form_id,pid,user,groupname,authorized,formdir) VALUES (?,?,'New Patient Encounter',?,?,'admin','Default',1,'newpatient')", [$dos, $enc, $feId, $pid]);
  $dx = $c['claim_info']['diagnoses'];
  foreach ($dx as $d) {
    $code = strlen($d) > 3 && strpos($d, '.') === false ? substr($d, 0, 3) . '.' . substr($d, 3) : $d;
    $ins("INSERT INTO billing (date,code_type,code,pid,provider_id,user,groupname,authorized,encounter,code_text,billed,activity,units,fee) VALUES (?,'ICD10',?,?,?,1,'Default',1,?,'',0,1,1,0)", [$dos, $code, $pid, $provs[$pk], $enc]);
  }
  foreach ($c['lines'] as $l) {
    $just = '';
    foreach ($l['dx_pointers'] ?? [] as $ptr) { $i = strpos('ABCDEFGHIJKL', $ptr); if ($i !== false && isset($dx[$i])) { $d = $dx[$i]; $just .= 'ICD10|' . (strlen($d) > 3 && strpos($d, '.') === false ? substr($d, 0, 3) . '.' . substr($d, 3) : $d) . ':'; } }
    $ins("INSERT INTO billing (date,code_type,code,pid,provider_id,user,groupname,authorized,encounter,code_text,billed,activity,payer_id,modifier,units,fee,justify,x12_partner_id) VALUES (?,?,?,?,?,1,'Default',1,?,'',0,1,?,?,?,?,?,?)",
      [$dos, preg_match('/^[A-Z]/', $l['cpt']) ? 'HCPCS' : 'CPT4', $l['cpt'], $pid, $provs[$pk], $enc, $inscos[$p['payer_id']], implode(':', $l['modifiers']), $l['units'], $l['charge'], $just, $partner]);
  }
  $log = '';
  try { $x12 = X125010837P::genX12837P($pid, $enc, $partner, $log, false, false, 1); /* HLcount 1, as OpenEMR batch generator passes */ } catch (Throwable $e) { $x12 = ''; $log .= '*** EXCEPTION ' . $e->getMessage(); }
  preg_match_all('/\*\*\* ([^\n]+)/', $log, $m);
  $results[$c['claim_id']] = ['openemr_errors' => array_values(array_unique($m[1])), 'x12' => $x12];
}
file_put_contents($outFile, json_encode($results, JSON_PRETTY_PRINT));
echo count($results) . " claims generated\n";
