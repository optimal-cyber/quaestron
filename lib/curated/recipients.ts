/**
 * Which federal registrants each vendor is, reviewed by hand.
 *
 * `parents`: UEIs in USAspending's recipient list that are this vendor. Their
 * subsidiaries are looked up, not guessed.
 * `names`: exact legal names, for vendors whose own parent is another company
 * (Dynetics belongs to Leidos but is its own page here). A UEI named here wins
 * over the parent's family, so no award is counted for two vendors. Names also
 * settle companies that changed hands: Sikorsky went from UTC to Lockheed.
 *
 * `npm run fetch:recipients` expands this into recipient-ueis.json. A vendor
 * absent from this file has no verified UEI, so its awards stay unpublished.
 */
export interface CuratedRecipient {
  parents?: string[]
  names?: string[]
  /** Single registrants under another parent record, reviewed one by one: UEI -> name. */
  also?: Record<string, string>
  /** Legal names never to accept from the family: units since sold. */
  exclude?: string[]
  /** Text that finds the parents in the recipient list; the slug if absent. */
  search?: string
}

export const CURATED_RECIPIENTS: Readonly<Record<string, CuratedRecipient>> = {
  'lockheed-martin': { parents: ['ZFN2JJXBLZT3'], names: ['Lockheed Martin Corporation', 'Sikorsky Aircraft Corporation', 'Sikorsky Support Services, Inc.', 'Derco Aerospace, Inc.', 'Derco Repair Services, Inc.', 'Helicopter Support, Inc.', 'Keystone Helicopter Corp', 'LifePort LLC', 'EnFlite LLC', 'Composite Technology, Inc.', 'Lockheed Martin Aculight Corporation'], exclude: ['PAE Technical Services GmbH'],
    also: { FFCACKWGH4W9: 'LOCKHEED MARTIN CORPORATION', LX4WN7ZGELJ3: 'LOCKHEED MARTIN TACTICAL SYSTEMS COMPANY' } },
  boeing: { parents: ['NU2UC8MX6NK1'], names: ['The Boeing Company'],
    also: { TJ7ASQGRA6B9: 'THE BOEING COMPANY', QPHEMY5GN8E8: 'BOEING AEROSPACE OPERATIONS, I', N8UJGSKQW7N3: 'BOEING NORTH AMERICAN, INC' } },
  'rtx-corporation': { search: 'rtx', parents: ['PPLZG8J3N9D4', 'KQG9ZKVSELH6'], exclude: ['Carrier Corporation', 'Carrier Rental Systems, Inc.', 'Carrier Kaltetechnik Deutschland GmbH', 'Carrier Refrigeration Distribution Italy SpA', 'Carrier SpA', 'Otis Elevator Company', 'Otis (Pty) Ltd', 'Otis', 'Safran Actuation Systems UK Limited'] },
  raytheon: { names: ['Raytheon Company', 'Raytheon Systems Limited', 'Raytheon Systems International Company', 'Raytheon Southeast Asia Systems Company', 'Raytheon Command & Control Solutions LLC'],
    also: { JPJCZUSL7KQ1: 'RAYTHEON TI SYSTEMS INC', X6H8KDBJJGD9: 'RAYTHEON TECHNICAL SERVICES COMPANY LLC' } },
  'northrop-grumman-corporation': { search: 'northrop grumman', parents: ['NKVZLJL93QT6'], names: ['Northrop Grumman Corporation', 'Northrop Grumman Systems Corporation', 'Northrop Grumman Information Technology Inc', 'Northrop Grumman Space & Mission Systems Corp.', 'Northrop Grumman Enterprise Management Services Corporation', 'Orbital Sciences LLC', 'Alliant Techsystems Operations LLC'],
    also: { G7E7ZSRKME17: 'NORTHROP GRUMMAN CORPORATION', QECLBYN5D5A3: 'ATK SPACE SYSTEMS LLC', EQGSGNMZQB45: 'NORTHROP GRUMMAN ENTERPRISE MANAGEMENT SERVICES CORPORATION', T1EHDMQVDM77: 'NORTHROP GRUMMAN CORPORATION', NPTGYPJ717W3: 'NORTHROP GRUMMAN DEFENSE MISSION SYSTEMS, INC.', S17ABMP8UU63: 'NORTHROP GRUMMAN PARK AIR SYSTEMS AS' } },
  'general-dynamics': { parents: ['VF58HFRNGEL8', 'FAZSFFE6CST9', 'S2L2MCGC1XM3'], names: ['General Dynamics Information Technology, Inc.', 'General Dynamics Land Systems - Force Protection Inc.', 'Vangent, Inc.'],
    also: { TFV7NGH29CS8: 'CSRA LLC' } },
  'bae-systems': { parents: ['UVUTB62B9AV3', 'HPDLRXR4FYX5'],
    also: { MJBJKUMUNBY7: 'BAE SYSTEMS TACTICAL VEHICLE SYSTEMS LP', P88EH5SLS536: 'BAE SYSTEMS SURVIVABILITY SYSTEMS LLC', P14ZXZ9XE7K9: 'BAE SYSTEMS HAWAII SHIPYARDS INC.', LY46BLBGC3C9: 'BAE SYSTEMS TECHNICAL SERVICES', DWYUNSX4LC35: 'BAE SYSTEMS GLOBAL COMBAT SYSTEMS LTD', TS1YDMPKRHG3: 'BAE SYSTEMS INFORMATION AND ELECTRONIC SYSTEMS INTEGRATION INC.', FYW5MXCPVCR3: 'BAE SYSTEMS PROTECTION SYSTEMS INC.' } },
  leidos: { parents: ['ZL41ERXMPAR3', 'MDSWM6MB1BH7'], names: ['Leidos, Inc.', 'Leidos Government Services, Inc.', 'Leidos Technical Services, Inc.', 'Leidos Engineering & Sciences, LLC', 'Leidos AspenMed Services LLC', 'Leidos Aspen Systems Corp', 'Leidos SMS Inc', 'Leidos Federal Healthcare, Inc.', 'Leidos Digital Solutions Inc', 'Leidos Management Systems Designers, Inc.', 'Leidos Security Detection & Automation, Inc.', 'QTC Medical Services Inc', 'Leidos Integrated Technology, LLC', 'Leidos Information Technology Commercial Corporation'],
    also: { DUALBGMLD2N5: 'LEIDOS SECURITY DETECTION & AUTOMATION, INC.' } },
  l3harris: { parents: ['SJULQDJ8NZU7'], names: ['L3Harris Technologies, Inc.', 'L3 Technologies, Inc.', 'Harris Corporation'], exclude: ['BWXT Ordnance Tennessee, Inc.', 'Acron Aviation, Inc.', 'Acron Aviation Training Solutions'] },
  'booz-allen-hamilton': { search: 'booz allen', parents: ['MBPHTU7Y9S65'] },
  // Not by name: until 2013 "Science Applications International Corporation"
  // was the company now called Leidos.
  saic: { search: 'science applications international', parents: ['MMLKPW9JLX64', 'RE7WMNV9L719'], exclude: ['ASRC Federal Facilities Logistics, LLC'] },
  textron: { parents: ['HKUMGJBEMKN3', 'WEE9WFHMACH9'],
    also: { HW7JDAG1UYU5: 'BELL HELICOPTER TEXTRON INC', THNPRKLJPA62: 'TEXTRON SYSTEMS CORP', JUT5ATLR6SF5: 'TEXTRON INC' } },
  peraton: { names: ['Peraton Inc.', 'Peraton Risk Decision Inc.', 'Peraton Enterprise Solutions LLC', 'Peraton Labs Inc', 'Peraton Government Communications Inc.', 'Peraton Services & Solutions Inc.'],
    also: { CJ38H41QMGA1: 'PERATON TECHNOLOGY SERVICES INC.', P6VQV3T5ZTH4: 'PERATON AEROSPACE & DEFENSE INC.', V7NWCFJKNVN6: 'PERATON HEALTHCARE SOLUTIONS LLC', KXRRR28NB974: 'PERATON TECHNOLOGY SERVICES INC.', DKHXM53V1BU5: 'PERATON TECHNOLOGY SERVICES INC' } },
  aecom: { parents: ['EPUXNLX5EYC4', 'NACNFSZD87F6'], names: ['AECOM International Inc.'], exclude: ['Amentum Special Mission Services, Inc.', 'Amentum National Security Programs, Inc'],
    also: { QT2JD9RW24E5: 'URS FEDERAL SERVICES, INC.', QBX4QNGYXGB4: 'URS FEDERAL SERVICES INC.', QKXCUBQF9NT9: 'URS FEDERAL SERVICES INTERNATIONAL, INC', SXPWLPBK75A1: 'URS GROUP, INC.', L8ANVDZ3LP86: 'AECOM ENERGY & CONSTRUCTION, INC.', P4M1U7WAPLW7: 'URS GROUP, INC.', H2EAEKAPSSD3: 'URS GROUP, INC.', G8M4H7N9VH83: 'URS GROUP INC' } },
  jacobs: { parents: ['MS4JKPLLQ4X9'],
    also: { W3VJLEMHAH31: 'JACOBS TECHNOLOGY INC.', VN29VGL4X314: 'JACOBS TECHNOLOGY INC', LWAGRS6GSND3: 'JACOBS TECHNOLOGY INC.', QNPUT581E372: 'JACOBS TECHNOLOGY INC.', G7NQTSNVR846: 'JACOBS FACILITIES INCORPORATED', E9M7SQV6N9R9: 'JACOBS STRATEGIC SOLUTIONS GROUP INC.' } },
  'general-atomics': { parents: ['ZH4NVFG3Z526'], names: ['General Atomics', 'General Atomics Aeronautical Systems, Inc.', 'General Atomics Integrated Intelligence, Inc.'],
    also: { Z6VJKY9LR9M5: 'GENERAL ATOMICS AEROTEC SYSTEMS GMBH', CB36HWQLPNT3: 'GENERAL ATOMICS', C4HFRFHHV3H9: 'GENERAL ATOMICS SYSTEMS INTEGRATION, LLC' } },
  kbr: { parents: ['VJ3XVZC76HT9', 'TGPKTMN8YL31'],
    also: { FYDWBRMLRJM7: 'KBR WYLE SERVICES, LLC', QWBYGNFNT4T6: 'KBR WYLE SERVICES, LLC' } },
  parsons: { parents: ['FFCMDLMXRK49'],
    also: { E1NQG5JZFSS5: 'PARSONS GOVERNMENT SUPPORT SERVICES INC', HV36BGW8JDH5: 'PARSONS GOVERNMENT SERVICES INC.' } },
  'accenture-federal-services': { names: ['Accenture Federal Services LLC'] },
  mantech: { names: ['ManTech International Corporation', 'ManTech Advanced Systems International, Inc.', 'ManTech SRS Technologies, Inc.', 'ManTech Telecommunications and Information Systems Corporation', 'ManTech TSG-1 Joint Venture', 'ManTech TSG-2 Joint Venture'],
    also: { LPANPM31AFZ1: 'MANTECH MGS, INC.', CJFFSEURQN97: 'MANTECH INFORMATION SYSTEMS & TECHNOLOGY CORPORATION', DG2GQ6XXZCJ7: 'MANTECH SYSTEMS ENGINEERING CORPORATION', MVN5YEBDLG69: 'MANTECH MISSION, CYBER AND TECHNOLOGY SOLUTIONS, INC.', QDM1JF2FK344: 'MANTECH SENSOR TECHNOLOGIES, INC.', TLG2A5JNJ2N1: 'MANTECH TELECOMMUNICATIONS AND INFORMATION SYSTEMS CORPORATION', JBZAGKRM7FF4: 'MANTECH ENTERPRISE MANAGEMENT, INC.' } },
  'sierra-nevada': { parents: ['N1PWVLN6F4U1', 'DD2QET4D27T3', 'GS5NFFY1MC13'] },
  oracle: { parents: ['ZFKQZW16QPU3', 'HE98WLUBNW88'],
    also: { VNPBYNRX67H4: 'ORACLE USA, INC.', PD3DCPCM3NB6: 'ORACLE CORPORATION', J3TKCN6S76D6: 'ORACLE CORPORATION' } },
  spacex: { search: 'space exploration technologies', parents: ['C6M7C2FLKER5'],
    also: { UWSJVJQGB2X5: 'SPACE EXPLORATION TECHNOLOGIES CORP.' } },
  microsoft: { parents: ['NX52EXRHRDK7', 'FMVPEWNJGLM1', 'XHB1K9HA7VQ1'] },
  'geo-group': { parents: ['JMLKZZ1NL2Z6'] },
  caci: { parents: ['QSRTXLFKV857', 'Y9CDLHK3A125', 'E5E6SMMJYPL3', 'EPPXR2P9KYU6'], names: ['CACI Premier Technology, LLC', 'CACI Enterprise Solutions, LLC', 'CACI NSS, LLC', 'CACI-WGI, LLC'],
    also: { LB65MGY5PWP3: 'CACI DATA TACTICS CORPORATION', XT5DJJULUMV5: 'CACI, INC.-FEDERAL', M8CZJ46FYKB6: 'CACI INTELLIGENCE SOLUTIONS, LLC', CAYLP62JXMB7: 'CACI INC - FEDERAL' } },
  'cgi-federal': { names: ['CGI Federal Inc.'] },
  'aerojet-rocketdyne': { names: ['Aerojet Rocketdyne, Inc.', 'Aerojet Rocketdyne of DE, Inc.', 'Aerojet Rocketdyne Holdings, Inc.', 'Aerojet Rocketdyne Coleman Aerospace, Inc.', 'Aerojet Ordnance Tennessee, Inc.'] },
  corecivic: { parents: ['HJGMJN1JKL46'] },
  palantir: { parents: ['FSY4LVSBGWB7', 'CE4RDY9B3ML6'],
    also: { LHNHHM9L5FJ9: 'PALANTIR USA INC.' } },
  kratos: { parents: ['V1Q4EJF67641', 'GURMFDFLENX4', 'FLLRPTP8S7N4', 'D7GMZLLJLXB3', 'U36PKJPTFTD8', 'GM11ZH81LBY7'],
    also: { CQQAZNLAJHG1: 'KRATOS DEFENSE & ROCKET SUPPORT SERVICES, INC', LHB4M9WHT686: 'KRATOS COMMUNICATIONS, INC' } },
  unisys: { parents: ['LVM1BDGL5BN3'], names: ['Unisys Corporation'] },
  leonardo: { search: 'leonardo drs', parents: ['UP54BEGGMGV5'],
    also: { FG7HKV9NTDK5: 'DRS SUSTAINMENT SYSTEMS, INC', MC27B7LGBL34: 'DRS NETWORK & IMAGING SYSTEMS LLC', QP2WQCQ8C769: 'LEONARDO HELICOPTERS US CORPORATION', H4AEHXNM7E78: 'LEONARDO US AIRCRAFT, LLC', JLREE96WGKM5: 'LAUREL TECHNOLOGIES PARTNERSHIP', W8PTMRME1496: 'LEONARDO SPA' } },
  g4s: { parents: ['H5M2KCZCA9M3', 'DQLPJN54UMW4'],
    also: { TC6KLMJ46U89: 'G4S SECURE SOLUTIONS (PUERTO RICO), INC.', YX8LKAH55HW7: 'G4S SECURE SOLUTIONS INTERNATIONAL INC.', E1L9YTY1M7R9: 'G4S JUSTICE SERVICES, LLC', GHFJLV19EVY5: 'G4S PERU S.A.C.' } },
  mvm: { parents: ['ZHJYA5NN32Z5'] },
  aerovironment: { parents: ['MWKWXVSSC518', 'YJG1MDHLBC88'] },
  'ernst-young-llp': { search: 'ernst & young', parents: ['S4LLTLHHDFG9'] },
  anduril: { parents: ['EPJXQLHEJ4Q7', 'MKV8NLBR4191', 'JA9NV8H3L2T9', 'T7XMQQPLGTJ1'], names: ['Anduril Industries, Inc.'] },
  'elbit-systems': { parents: ['K7P5PVZPPHH1', 'MYE5L662RU13'],
    also: { RTWZD6N3T8L6: 'M7 AEROSPACE LLC', F915L3EP2PE5: 'ELBITAMERICA, INC.', QP32A82TA5G8: 'ELBITAMERICA, INC.', SCN9RZ3BSK15: 'ELBIT SYSTEMS BMD AND LAND EW - ELISRA LTD', GUWJUXAM1J79: 'IMI SYSTEMS LTD', KUP1EFMNHY39: 'CYCLONE AVIATION SERVICES 1972 LTD.' } },
  dynetics: { names: ['Dynetics, Inc.', 'Dynetics Technical Solutions Inc'] },
  'chenega-corporation': { search: 'chenega', parents: ['ZHEGXL9HYV43'],
    also: { J6G4KHLDGTQ6: 'CHENEGA TECHNICAL INNOVATIONS, LLC', G3T9NMVKRMB5: 'CHENEGA INTEGRATED MISSION SUPPORT, LLC' } },
  saab: { parents: ['P4NBU9WKGGH3', 'ZD7EPRBLAAH5', 'NQEMKX3MRBV6', 'NZGTJLGTGAL8'],
    also: { N8CUN7TANRL6: 'SAAB SENSIS CORPORATION' } },
  'johnson-controls': { parents: ['LFD2YFMZJ1J3', 'SLD5KEGGLLZ3', 'SK1EKRJUEKA7', 'RXNUR4G46NG3', 'YV2MG1WKYEQ3', 'G15SWMLGAX81'],
    also: { FEP3DH1VXDD3: 'JOHNSON CONTROLS, INC.', KNBGJ7AMML16: 'JOHNSON CONTROLS, K.K.', UK5JX4P5X428: 'JOHNSON CONTROLS, INC.', C43SEVJR1CC5: 'JOHNSON CONTROLS, INC', T2V8LC5R6K63: 'JOHNSON CONTROLS FIRE PROTECTION LP' } },
  'motorola-solutions': { parents: ['HFK9V1G2B513', 'G2LUXP8ND8U6', 'KHTDDZHHW8L7', 'HLLPW1Z5UBT3'] },
  insitu: { names: ['Insitu, Inc.'] },
  'teledyne-flir': { parents: ['VEM6L3BCUJ51', 'G7WGK6L5ES76', 'UNGJTMCSDB81', 'F11UCKNJJHX8'], names: ['Teledyne FLIR Defense, LLC', 'Teledyne FLIR Detection, Inc.', 'Teledyne FLIR Unmanned Ground Systems, Inc'],
    also: { SPTTT1DJTAK3: 'TELEDYNE FLIR DEFENSE, INC', Y9MJH96A29F3: 'TELEDYNE FLIR EOC, LLC', LDQPQ4BZ3TF9: 'FLIR UNMANNED AERIAL SYSTEMS ULC' } },
  'mathematica-inc': { search: 'mathematica', parents: ['T41EGEAK2L35', 'UJMMR3K2CDK6'] },
  ibm: { names: ['International Business Machines Corporation'],
    also: { V649M9FKMPE8: 'IBM WORLD TRADE CORPORATION', MDRUL5CLUW77: 'INTERNATIONAL BUSINESS MACHINE', SKY3ZANK9MM3: 'IBM CREDIT LLC' } },
  qinetiq: { parents: ['D59PAWL7C3J5', 'Q7UNUMV86WN3', 'LL4CVJVLBGN1'], exclude: ['Peraton Aerospace & Defense Inc.', 'Vencore Services and Solutions, Inc.', 'Analex Corporation'],
    also: { JQNKMXY9Y2L3: 'QINETIQ NORTH AMERICA, INC.', XDF1FRDG8KK4: 'FOSTER-MILLER, INC.' } },
  cisco: { parents: ['V3JJMWE4SRC6'] },
  'telos-corporation': { search: 'telos', parents: ['JLW7WAKPEKD4'],
    also: { WJCQPPSLQXQ3: 'TELOS CORPORATION (CALIFORNIA)' } },
  dewberry: { parents: ['K3WDSCEDY1V5', 'NER1TFMKMXG6'],
    also: { L79KN1MBFPT7: 'DEWBERRY CONSULTANTS LLC', CG6JSKCHEKN6: 'DEWBERRY DESIGN-BUILDERS INC', F987JGE2MKN7: 'DEWBERRY ARCHITECTS INC.', KGLSX6KBG2B5: 'DEWBERRY DEL CARIBE LLC' } },
  ntrepid: { parents: ['DH3LFS1ELS76'] },
  'shield-ai': { names: ['Shield AI Inc'] },
  epirus: { names: ['Epirus, Inc'] },
  'rebellion-defense': { names: ['Rebellion Defense Inc'],
    also: { KV99RGJA8NK3: 'REBELLION DEFENSE INC' } },
  'saronic-technologies': { names: ['Saronic Technologies, Inc.'],
    also: { JZ14WLJDYM71: 'SARONIC TECHNOLOGIES, INC' } },
}
