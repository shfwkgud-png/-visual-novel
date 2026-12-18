/* Hogwarts living-world scene director.
   A scene stays open for as many dialogue turns as the player wants.
   NPC appointments, the world's calendar, and mutually exclusive encounters
   advance ONLY at explicit scene boundaries. All state is serializable. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PandoraHogwartsWorld = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const KIND = { plot:'정사 사건', person:'개인 사건', life:'학교 생활', aftermath:'선택의 후폭풍', chapter:'원작 장별 생활 사건' };
  const schoolYear=globalThis.PandoraHogwartsSchoolYear||(typeof require==='function'?require('./school-year.js'):null);
  let CHAPTER_CATALOG=null,CHAPTER_HELPER=null;
  function installChapterCatalog(catalog,helper) {
    if (!catalog||!catalog.byId||!helper||typeof helper.nextPlayable!=='function')throw Error('Hogwarts chapter catalog is not ready');
    CHAPTER_CATALOG=catalog;CHAPTER_HELPER=helper;
    return catalog.summary;
  }
  const EVENT_CHOICE = /^▶\s*선택\s*\[([a-z0-9_-]+)\]\s*([a-z0-9_-]+)\b/i;
  // JavaScript \b only recognizes ASCII word characters: after Korean text it
  // does NOT match a space. These controls were falling through into AI chat.
  const SCENE_NEXT = /^▶\s*(?:다음 장면|학사 장면 이어가기)(?=\s|$)/;
  const fastChoice='▶ 다음 주요 일정 — 일상을 건너뛰고 약속이나 주요 사건으로';
  const SCENE_FINISH = /^▶\s*장면 마치기(?=\s|$)/;
  // Fixed design anchors are intentionally broad except for unambiguous canon dates
  // (e.g. Halloween). Other dates are scenario pacing, NOT asserted novel canon.
  const EVENTS = [
    { id:'first_invitations', year:1, date:'1991-09-03', slot:2, kind:'person',
      title:'같은 저녁, 다른 두 통의 초대', background:'corridor', actors:['malfoy','crabbe','goyle','hermione'],
      intro:'입학식이 끝난 지 이틀째. 헤르미온느는 함께 도서관에서 과제를 조사하자고 한다. 거의 동시에 여성 말포이는 슬리데린 학생들의 비공식 모임에 당신을 초대한다. 두 약속은 같은 저녁이다. 누군가의 하루는 당신이 없어도 계속된다.',
      options:[
        {id:'malfoy',label:'말포이의 모임에 간다',openingCast:['crabbe','goyle'],intent:'모임 입구에 크래브와 고일이 함께 있다. 크래브가 먼저 말을 걸고 고일은 주위를 살핀 뒤 짧게 거든다. 두 사람이 한 말은 각자의 dialogue에 담는다. 말포이는 쉽게 마음을 열지 않으며 혈통과 가문에 대한 날 선 질문을 한다.',delta:{malfoy:3,hermione:-1},flags:{first_circle:'malfoy'},offscreen:'헤르미온느는 혼자 과제를 조사했고, 도와주지 않은 일을 기억한다.'},
        {id:'hermione',label:'헤르미온느와 도서관에서 공부한다',intent:'도서관에서 헤르미온느를 돕는다. 그녀는 실제 실력과 태도를 보고 판단하며 호의적으로 미리 굴지 않는다.',delta:{malfoy:-1,hermione:3},flags:{first_circle:'hermione'},offscreen:'말포이는 크래브와 고일과 함께 모임을 열었고, 당신의 불참을 기억한다.'},
        {id:'alone',label:'두 약속 모두 거절하고 혼자 탐색한다',intent:'성의 비밀 통로를 혼자 탐색한다. 발견이나 위험은 현재 능력에 맞게 제한한다.',delta:{malfoy:-1,hermione:-1},flags:{first_circle:'independent'},offscreen:'말포이는 자신의 모임을 진행하고, 헤르미온느는 혼자 과제를 마쳤다.'}
      ]},
    { id:'snape_class',year:1,date:'1991-09-09',slot:1,kind:'life',
      title:'스네이프의 첫 질문',background:'potions',actors:['snape','neville','hermione'],
      intro:'지하 마법약 교실. 첫 실습이 한창인데 네빌의 솥에서 위험한 연기가 치솟는다. 스네이프의 시선이 당신에게 닿는다. 수업에서 한 선택이 앞으로 누가 당신을 믿는지 바꾼다.',
      options:[
        {id:'protect',label:'네빌을 돕고 책임을 함께 진다',intent:'네빌의 실수를 막고 스네이프의 질책도 감수한다.',delta:{neville:3,snape:-1},flags:{snape_class:'protect'},offscreen:'네빌은 도움을 잊지 않고, 스네이프는 당신이 규칙보다 친구를 택한 사실을 기억한다.'},
        {id:'challenge',label:'스네이프의 방식에 공개적으로 이의를 제기한다',intent:'근거를 들어 교수에게 반박한다. 무모함에는 불이익이 따라야 한다.',delta:{snape:-2,hermione:1},flags:{snape_class:'challenge'},offscreen:'교실에 당신의 행동에 관한 소문이 퍼진다.'},
        {id:'focus',label:'수업을 수습하고 조용히 실력을 증명한다',intent:'위험을 안전하게 수습하는 데 집중하되 다른 사람의 공은 빼앗지 않는다.',delta:{snape:1,neville:0},flags:{snape_class:'focus'},offscreen:'네빌은 다른 이의 도움으로 실습을 마친다.'}
      ]},
    { id:'midnight_corridor',year:1,date:'1991-09-22',slot:3,kind:'aftermath',
      sceneGuide:'말포이가 나타나지 않고 필치의 순찰을 피해 달아난 해리 일행이 세 머리 개와 함정문을 마주치는 경로다. 플레이어가 어디까지 동행했는지 따르고 다른 일행이 겪은 장면을 자동 목격으로 돌리지 않는다.',
      title:'밤의 결투 약속',background:'corridor',actors:['malfoy','harry','ron'],
      intro:'해리와 말포이가 밤늦게 결투를 약속했다는 소문이 돈다. 약속을 곧이곧대로 믿는 학생도, 함정을 의심하는 학생도 있다. 필치는 야간 순찰을 시작했다.',
      options:[
        {id:'warn',label:'해리에게 함정일 수 있다고 경고한다',intent:'해리에게 의심을 전하고 선택은 그에게 맡긴다.',delta:{harry:2,malfoy:-1},flags:{night_duel:'warned'},offscreen:'말포이는 계획이 엇나간 원인을 찾기 시작한다.'},
        {id:'follow',label:'멀리서 사건을 관찰한다',intent:'눈에 띄지 않게 뒤따라간다. 관찰 범위 밖의 비밀은 알 수 없다.',delta:{malfoy:0,harry:0},flags:{night_duel:'observed'},offscreen:'다른 학생들은 저마다 결투 소문에 반응한다.'},
        {id:'avoid',label:'이 일에 개입하지 않고 기숙사로 돌아간다',intent:'위험한 야간 이동을 피하고 방으로 돌아간다.',delta:{},flags:{night_duel:'ignored'},offscreen:'결투 약속과 복도 소동은 당신 없이 진행된다.'}
      ]},
    { id:'halloween_troll',year:1,date:'1991-10-31',slot:2,kind:'plot',
      title:'핼러윈, 트롤 침입',background:'great_hall',actors:['harry','ron','hermione','quirrell','mcgonagall'],
      intro:'핼러윈 만찬 도중 퀴렐이 들어와 트롤 침입을 알린다. 교수들은 학생들을 통제하려 하지만, 헤르미온느가 어디에 있는지 아는 사람은 거의 없다. 당신에게는 제한된 시간과 정보만 있다.',
      options:[
        {id:'rescue',label:'헤르미온느가 있을 법한 곳으로 달려간다',intent:'교수의 통제를 벗어나 헤르미온느를 찾는다. 트롤과의 대면에는 실제 실패·부상 위험이 있고 다른 이들이 동시에 행동한다.',delta:{hermione:3,harry:1,ron:1},flags:{troll_intervention:'rescue_attempt'},offscreen:'해리와 론도 헤르미온느를 찾으려 움직인다. 누가 먼저 도착하는지는 그날 실제 장면에서 결정한다.'},
        {id:'teachers',label:'교수에게 위치 정보를 알리고 구조를 돕는다',intent:'안전한 구조 협조를 택한다. 교수들의 행동을 내 의지로 조종하지 않는다.',delta:{mcgonagall:2,hermione:1},flags:{troll_intervention:'informed_staff'},offscreen:'해리와 론은 자신들의 판단으로 움직인다. 당신이 못 본 구출 과정은 직접 목격한 것으로 기록하지 않는다.'},
        {id:'safe',label:'기숙사 학생들을 먼저 안전하게 이동시킨다',intent:'근처 학생들의 피난과 수습에 집중한다.',delta:{neville:1},flags:{troll_intervention:'evacuation'},offscreen:'다른 장소의 트롤 사건과 해리 일행의 선택은 당신 없이 계속된다.'}
      ]},
    { id:'first_quidditch',year:1,date:'1991-11-10',slot:1,kind:'plot',
      title:'첫 퀴디치 경기',background:'quidditch',actors:['harry','ron','hermione','snape'],
      intro:'관중석이 흔들리는 첫 퀴디치 경기. 해리의 빗자루가 비정상적으로 날뛰기 시작하고, 누군가 교수석을 노려본다. 지금 당신이 아는 건 눈앞의 광경뿐이다.',
      options:[
        {id:'investigate',label:'교수석의 이상 징후를 조사한다',intent:'자기 자리에서 관찰하고 현재 목격한 것만 추론한다. 범인의 정체를 전지적으로 알아내지 마라.',delta:{hermione:1},flags:{broom_response:'investigated'},offscreen:'경기의 진상은 관계자 각자의 지식에 따라 비밀로 남는다.'},
        {id:'help',label:'관중에게 위험을 알리고 도움을 청한다',intent:'관중의 안전과 도움을 우선한다.',delta:{harry:1},flags:{broom_response:'alerted'},offscreen:'현장의 교수들은 독립적으로 행동한다.'},
        {id:'watch',label:'침착하게 경기의 흐름을 지켜본다',intent:'우선 주변에서 무엇이 벌어지는지 확인한다.',delta:{},flags:{broom_response:'watched'},offscreen:'사건은 당신의 직접 개입 없이 진행된다.'}
      ]},
    { id:'winter_choice',year:1,date:'1991-12-24',slot:2,kind:'person',
      title:'크리스마스 이브의 빈 자리',background:'dormitory',actors:['malfoy','hermione','hagrid'],
      intro:'방학을 앞둔 호그와트. 어떤 학생은 집으로 돌아가고, 어떤 학생은 성에 남는다. 당신에게도 서로 다른 사람들과 보낼 시간이 있지만 모두를 만날 수는 없다.',
      options:[
        {id:'malfoy',label:'말포이의 겨울 모임에 참석한다',intent:'말포이의 가족 기대와 사교 관계에 관한 긴장감을 본다. 관계가 좋지 않다면 초대가 냉담하거나 조건부일 수 있다.',delta:{malfoy:2},flags:{winter:'malfoy'},offscreen:'헤르미온느는 별도의 공부 계획을 진행하고 해그리드는 자신의 일과를 이어간다.'},
        {id:'study',label:'도서관에서 공부와 조사를 이어간다',intent:'스스로 공부하고 헤르미온느와 함께할 가능성을 살핀다. 친분은 현재 관계값을 따르게 한다.',delta:{hermione:2},flags:{winter:'study'},offscreen:'말포이의 모임은 다른 학생들과 진행된다.'},
        {id:'hagrid',label:'해그리드의 오두막을 방문한다',intent:'해그리드와 차를 마시며 학교 생활에 관한 이야기를 듣는다. 위험한 비밀은 쉽게 말하지 않는다.',delta:{hagrid:2},flags:{winter:'hagrid'},offscreen:'기숙사 모임과 도서관 일정은 독립적으로 끝난다.'}
      ]},
    {id:'christmas_parcels',year:1,date:'1991-12-25',slot:0,kind:'life',title:'크리스마스 아침의 선물',background:'great_hall',actors:['ron','fred','george'],
      intro:'방학 동안 남은 학생들 사이로 부엉이들이 내려앉는다. 론은 집에서 온 스웨터를 펼치고, 쌍둥이는 소포의 포장끈을 길게 이어 붙인다.',
      sceneGuide:'같은 아침 해리는 아버지가 남긴 투명망토를 개인적으로 받는다. 망토의 수취인은 해리다. 그가 직접 보여 주기 전에는 포장의 내용이나 소망의 거울 방을 플레이어에게 공개하지 않는다.',
      options:[
        {id:'breakfast',label:'론 옆에 앉아 방학 계획을 묻는다',intent:'성에 남은 학생들과 아침을 보내고 각자의 계획을 듣는다.',delta:{},flags:{},offscreen:'해리는 자신의 소포를 따로 연다.'},
        {id:'post',label:'집에 보낼 편지를 부엉이에게 맡긴다',intent:'플레이어가 직접 정한 수신인에게 편지를 보낸다.',delta:{},flags:{},offscreen:'남의 선물과 편지는 당사자들 사이의 일이다.'}
      ]},
    { id:'mirror_rumor',year:1,date:'1992-02-12',slot:2,kind:'life',
      sceneGuide:'도서관 조사의 실마리는 니콜라 플라멜의 이름과 연금술 기록이다. 직접 자료를 대조하거나 사실을 전해 들을 때만 마법사의 돌과 연결한다.',
      title:'도서관의 단서, 니콜라 플라멜',background:'library',actors:['hermione','harry','filch'],
      intro:'금지된 복도 근처에서 이상한 흔적이 발견된다. 도서관의 기록 몇 장도 사라졌다. 그 소문을 말하는 학생마다 본 것이 다르다.',
      options:[
        {id:'records',label:'도서관에서 정식 자료부터 조사한다',intent:'확인 가능한 자료만 조사한다. 초자연적 비밀은 자동으로 알아내지 못한다.',delta:{hermione:1},flags:{clue_path:'records'},offscreen:'해리는 자신이 겪은 일을 모든 사람에게 공개하지 않는다.'},
        {id:'corridor',label:'복도에서 위험을 감수하고 직접 단서를 찾는다',intent:'순찰에 걸리거나 빈손으로 돌아갈 수 있는 조사를 한다.',delta:{filch:-1},flags:{clue_path:'corridor'},offscreen:'기숙사에 조사가 소문으로 돌 수 있다.'},
        {id:'leave',label:'소문을 기록해 두고 학업을 우선한다',intent:'미확인 소문으로 무리하지 않는다.',delta:{},flags:{clue_path:'recorded'},offscreen:'조사는 다른 학생들이 계속한다.'}
      ]},
    { id:'spring_duel',year:1,date:'1992-04-03',slot:1,kind:'person',
      title:'누가 내 편인가',background:'dueling',actors:['malfoy','harry','neville'],
      intro:'결투 연습에서 말포이와 다른 학생들의 말싸움이 커진다. 1학년 내내 쌓아 온 관계가 이제 편을 가르는 이유가 된다. 누구도 당신을 자동으로 자기 편이라 여기지 않는다.',
      options:[
        {id:'mediate',label:'논쟁의 원인을 묻고 중재한다',intent:'상대의 말을 듣고 사실을 구분하려 한다. 무조건 모두와 친해지지는 않는다.',delta:{harry:1,malfoy:1},flags:{spring_duel:'mediated'},offscreen:'당신이 양쪽 편에 서지 않은 이유를 학생들마다 다르게 해석한다.'},
        {id:'defend',label:'친구로 선택한 사람을 공개적으로 지지한다',intent:'기존에 쌓인 관계를 기준으로 실제 가까운 쪽을 지지한다.',delta:{},flags:{spring_duel:'supported_friend'},offscreen:'지지받지 못한 쪽은 그 장면을 기억한다.'},
        {id:'practice',label:'말싸움 대신 자기 결투 실력을 보여준다',intent:'성급한 만능 마법은 불가능하다. 수련의 성취와 실패를 실제 준비 상태로 판정한다.',delta:{neville:1},flags:{spring_duel:'practiced'},offscreen:'학생들의 갈등은 당신이 자리를 떠난 뒤에도 계속된다.'}
      ]},
    { id:'norbert_hatching',year:1,date:'1992-04-07',slot:1,kind:'plot',
      title:'해그리드의 오두막',background:'hagrid_hut',actors:['hagrid','ron','harry','hermione'],
      intro:'봄날인데도 해그리드는 창문을 꼭 닫고 난로에 장작을 더 넣는다. 찻주전자를 들던 그의 손이 멎는다. 불 속에서 딱, 하고 껍데기가 갈라지는 소리가 난다.',
      options:[
        {id:'stay',label:'해그리드 곁에서 알이 깨지는 것을 지켜본다',intent:'눈앞에서 노르웨이 리지백 노버트가 부화한다. 해그리드의 애착과 성에서 용을 기를 수 없는 사정을 행동과 대화로 풀어낸다.',delta:{},flags:{norbert:'witness'},offscreen:'창밖을 지나간 사람이 누구인지 여기서는 알 수 없다.'},
        {id:'letter',label:'론에게 용을 돌볼 사람을 아는지 묻는다',intent:'론의 형 찰리가 루마니아에서 용을 돌본다는 이야기를 듣고 편지를 의논한다. 답장과 인계는 나중 일이다.',delta:{},flags:{norbert:'letter'},offscreen:'해그리드는 오두막에서 노버트를 돌본다.'}
      ]},
    { id:'norbert_delivery',year:1,date:'1992-05-09',slot:3,kind:'plot',
      sceneGuide:'해리는 크리스마스에 받은 투명망토에 상자를 가려 노버트를 천문탑으로 옮긴다. 찰리 본인은 루마니아에 있고 친구들이 빗자루로 데려간다. 망토를 두고 내려온 해리와 헤르미온느가 야간 순찰에 걸리는 흐름이다. 플레이어가 바꾼 결과와 실제 목격 범위를 따른다.',
      title:'천문탑에서의 한밤 약속',background:'astronomy',actors:['harry','hermione','filch'],
      intro:'통금 종이 울린 뒤, 천문탑으로 이어지는 계단에서 무거운 상자가 돌에 부딪히는 소리가 난다. 저 위에서 누군가 빗자루의 등불을 두 번 깜박인다.',
      options:[
        {id:'carry',label:'계단을 올라가 상자를 나르는 일을 돕는다',intent:'해리와 헤르미온느는 크리스마스에 해리가 받은 투명망토로 상자를 숨겨 왔다. 노버트를 찰리의 친구들에게 인계한다. 두 사람이 탑에 망토를 두고 내려가다 필치에게 들키는 경위는 플레이어가 현장에 머문 범위에서만 보여 준다.',delta:{},flags:{tower_errand:'helped'},offscreen:'탑 아래에서도 야간 순찰이 계속된다.'},
        {id:'detention',label:'순찰 중인 필치에게 나도 통금을 어겼다고 말한다',intent:'필치가 이름을 적고 맥고나걸이 야간 징계를 직접 통보했을 때만 detention 선택 결과를 확정한다. 노버트와 망토의 비밀을 저절로 알게 하지 않는다.',delta:{},flags:{tower_errand:'detention'},offscreen:'용의 인계는 탑 위에서 진행된다.'}
      ]},
    { id:'forest_warning',year:1,date:'1992-05-18',slot:3,kind:'plot',
      title:'금지된 숲에서 들려온 소리',background:'forbidden_forest',actors:['hagrid','harry','hermione','neville','malfoy'],
      intro:'밤이 되자 야간 통행으로 징계를 받은 학생들이 해그리드의 등불 앞으로 모인다. 숲 가장자리 풀잎에 은빛 핏방울이 묻어 있다. 해그리드는 다친 유니콘의 자취를 찾아야 한다고 말한다.',
      options:[
        {id:'with_hagrid',label:'해그리드를 도와 안전하게 조사한다',intent:'해그리드가 허락한 범위에서 발자국과 현장을 살핀다.',delta:{hagrid:2},flags:{forest:'helped'},offscreen:'다른 학생들은 자신들의 징계·수업과 관련된 일을 처리한다.'},
        {id:'secret',label:'규칙을 어기고 직접 추적한다',intent:'교직원 보호 없이 추적한다. 위험과 실패가 실제로 따를 수 있다.',delta:{hagrid:-1},flags:{forest:'sneaked'},offscreen:'누군가 숲에서 당신을 목격했을 가능성이 남는다.'},
        {id:'abstain',label:'무리하지 않고 정보를 기록해 둔다',intent:'안전한 경로로 소문을 확인한다.',delta:{},flags:{forest:'stayed'},offscreen:'금지된 숲의 사건은 다른 인물들의 선택대로 진행된다.'}
      ]},
    { id:'stone_finale',year:1,date:'1992-06-07',slot:2,kind:'plot',
      sceneGuide:'해그리드가 용알을 얻던 날 낯선 사람에게 음악을 들려주면 세 머리 개가 잠든다고 말한 일이 경비의 허점이다. 누구에게서 무엇을 들었는지 확인한 뒤에만 그 단서를 쓰고, 이미 경비가 달라졌다면 실제 경로를 따른다.',
      title:'함정문 너머의 밤',background:'corridor',actors:['harry','ron','hermione','mcgonagall'],
      intro:'시험이 끝나고도 호그와트는 조용하지 않다. 해리 일행은 무언가를 서두르는 눈치다. 당신은 1학년 동안 모아 온 정보와 신뢰만 가지고 판단해야 한다.',
      options:[
        {id:'follow',label:'해리 일행에게 협력을 제안한다',intent:'거절당할 가능성도 있다. 비밀을 알고 있다는 전제로 행동하지 말며 실제 준비와 신뢰에 따라 결과를 결정한다.',delta:{harry:2,hermione:1},flags:{stone_finale:'tried_to_join'},offscreen:'해리 일행은 당신의 참여 여부에 관계없이 자신의 결정을 내린다.'},
        {id:'report',label:'교수들에게 확인한 근거를 전달한다',intent:'확실한 증거만 말한다. 교수들은 독립적으로 판단한다.',delta:{mcgonagall:2},flags:{stone_finale:'reported'},offscreen:'학생들 역시 각자 상황에 맞춰 움직인다.'},
        {id:'protect',label:'친구들과 기숙사의 안전을 우선한다',intent:'학교 내부의 위험에 대비한다. 모든 핵심 사건의 현장에 억지로 끌려가지 않는다.',delta:{malfoy:0},flags:{stone_finale:'protected_house'},offscreen:'해리 일행의 핵심 대결은 현장에서 직접 보지 못한 것으로 기록한다.'}
      ]},
    { id:'end_of_first_year',year:1,date:'1992-06-26',slot:1,kind:'aftermath',
      title:'첫해의 마지막 기차',background:'hogwarts_courtyard',actors:['malfoy','hermione','harry'],
      intro:'첫 학년의 마지막 날. 지난 가을의 초대에 응했는지, 누구의 곁에 서 있었는지, 무엇을 보았는지가 작별 인사에 묻어난다. 다음 해에는 같은 관계로 돌아오지 못할 수도 있다.',
      options:[
        {id:'friends',label:'가까워진 친구들에게 작별을 고한다',intent:'쌓인 관계에 근거한 인사와 다음 학년의 약속을 나눈다.',delta:{},flags:{year1_end:'friends'},offscreen:'방학 동안 인물들의 각자 계획은 계속 진행된다.'},
        {id:'quiet',label:'혼자 한 해의 사건을 정리한다',intent:'자신이 실제로 목격한 것만 회고한다.',delta:{},flags:{year1_end:'quiet'},offscreen:'다른 학생들은 각자 떠나거나 방학을 시작한다.'},
        {id:'promise',label:'내년에는 다른 선택을 하겠다고 결심한다',intent:'달라질 수도 있는 관계와 선택에 관해 성찰한다.',delta:{},flags:{year1_end:'promise'},offscreen:'변화는 선언만으로 이루어지지 않고 다음 해 실제 행동으로 입증해야 한다.'}
      ]},
    {id:'chamber_opening',year:2,date:'1992-10-31',slot:2,kind:'plot',title:'벽에 남은 경고',background:'corridor',actors:['harry','hermione','malfoy'],intro:'학교 복도에 섬뜩한 메시지가 남고 학생들 사이에 혈통과 비밀의 방 소문이 번진다. 당신이 무엇을 알 수 있는지는 위치와 앞선 관계에 달려 있다.',options:[
      {id:'investigate',label:'현장의 소문과 증거를 구분한다',intent:'직접 확인 가능한 흔적만 조사한다.',delta:{hermione:1},flags:{chamber:'investigate'},offscreen:'학교의 공포는 다른 인물들의 선택에도 영향을 미친다.'},
      {id:'protect',label:'불안해하는 기숙사 학생들을 돕는다',intent:'기숙사 내에서 실제로 믿는 사람들을 돕는다.',delta:{neville:1},flags:{chamber:'protect'},offscreen:'다른 학생들도 자신들의 방식으로 대응한다.'},
      {id:'distance',label:'거리를 두고 변화를 주시한다',intent:'의심과 불확실성을 인정한다.',delta:{},flags:{chamber:'distance'},offscreen:'사건은 당신이 없더라도 진행된다.'}]},
    {id:'chamber_finale',year:2,date:'1993-06-15',slot:2,kind:'plot',title:'사라진 학생',background:'corridor',actors:['harry','ron','ginny'],intro:'학교의 봉쇄가 강화되며 한 학생이 사라졌다는 소식이 전해진다. 학교 전체가 긴장에 휩싸인다.',options:[
      {id:'search',label:'확인된 범위에서 수색을 돕는다',intent:'단서를 좇되 위험에 따른 대가를 인정한다.',delta:{ginny:1},flags:{chamber_end:'search'},offscreen:'해리는 자신이 발견한 단서를 활용해 독립적으로 움직인다.'},
      {id:'staff',label:'교직원과 함께 질서를 유지한다',intent:'학생 안전을 보조한다.',delta:{mcgonagall:1},flags:{chamber_end:'staff'},offscreen:'비밀의 방 내부는 직접 목격하지 않는 한 알지 못한다.'}]},
    {id:'azkaban_opening',year:3,date:'1993-09-01',slot:1,kind:'plot',title:'디멘터가 탄 열차',background:'hogwarts_express_compartment',actors:['harry','lupin','malfoy'],intro:'호그와트 특급열차의 실내가 갑자기 어두워진다. 디멘터의 존재를 감지한 학생들이 얼어붙고, 루핀 교수는 객실의 학생들을 보호하려 움직인다. 사건을 어떻게 받아들일지 당신이 결정할 수 있다.',options:[
      {id:'study',label:'루핀에게 방어법을 묻는다',intent:'학습과 연습에 실제 시간이 필요하다.',delta:{lupin:2},flags:{dementor:'study'},offscreen:'시리우스의 행방을 아무도 자동으로 알지 못한다.'},
      {id:'observe',label:'당장의 안전을 챙기고 사건을 관찰한다',intent:'증거 없는 단정 없이 관찰한다.',delta:{},flags:{dementor:'observe'},offscreen:'보안 강화는 계속된다.'}]},
    {id:'pettigrew_crossroads',year:3,date:'1994-06-15',slot:3,kind:'plot',title:'비명을 지르는 오두막의 비밀',background:'shrieking_shack',actors:['harry','ron','hermione','lupin','sirius'],intro:'오두막 근처에서 다툼이 벌어지고 시리우스 블랙의 정체를 둘러싼 이야기들이 충돌한다. 무엇을 믿을지는 지금껏 확인한 증거에 달렸다.',options:[
      {id:'intervene',label:'정면으로 진실 확인에 나선다',intent:'증거를 직접 확인해 행동한다. 피터가 도망칠지 여부는 실제 행동과 실패 가능성을 고려한다.',delta:{harry:1},flags:{pettigrew:'investigate'},offscreen:'누구의 생존과 탈출도 단정하지 말고 실제 결과가 기록될 때만 확정한다.'},
      {id:'stay',label:'섣부른 개입보다 안전한 증언을 남긴다',intent:'관찰한 범위만 증언한다.',delta:{},flags:{pettigrew:'witness'},offscreen:'오두막에서 벌어지는 다른 사건들은 각자 독립적으로 진행된다.'}]},
    {id:'goblet_tournament',year:4,date:'1994-10-31',slot:2,kind:'plot',title:'불의 잔의 이름',background:'great_hall',actors:['harry','cedric','malfoy'],intro:'트리위저드 대표가 발표되고 규칙을 벗어난 이름이 나온다. 학교 전체가 편을 나누기 시작한다.',options:[
      {id:'support',label:'소문보다 사실을 확인하고 해리에게 접근한다',intent:'상대가 즉시 신뢰하지 않을 수 있다.',delta:{harry:1},flags:{goblet:'support'},offscreen:'각 학교와 선수의 판단은 별개다.'},
      {id:'rival',label:'학생들 사이의 경쟁과 의혹을 추적한다',intent:'근거를 모으면서 위험을 감수한다.',delta:{},flags:{goblet:'rival'},offscreen:'시합은 당신이 없어도 계속된다.'}]},
    {id:'goblet_lake',year:4,date:'1995-02-28',slot:0,kind:'plot',title:'검은 호수의 두 번째 과제',background:'hogwarts_grounds',actors:['cedric','fleur','harry','krum'],
      intro:'검은 호수 기슭에 관중석이 섰다. 물 위의 부표가 흔들리고, 네 대표가 호각을 기다린다. 기슭에서는 수면 아래가 보이지 않는다.',
      options:[
        {id:'watch',label:'부표 옆 관중석에서 대표들을 지켜본다',intent:'출발, 기다림, 물 위로 돌아온 사람 순으로 눈에 보이는 것만 경험한다.',delta:{},flags:{lake_task:'watched'},offscreen:'구조 과정은 호수 아래에서 진행된다.'},
        {id:'shore',label:'기슭에 마른 담요를 가져다 놓는다',intent:'돌아오는 대표와 구조된 사람들을 기슭에서 돕는다. 선수 대신 과제에 참가하지 않는다.',delta:{},flags:{lake_task:'shore'},offscreen:'심사위원들이 기록을 정리한다.'}
      ]},
    {id:'goblet_graveyard',year:4,date:'1995-06-24',slot:3,kind:'plot',title:'시합이 끝난 밤',background:'great_hall',actors:['harry','cedric','albus'],intro:'세 번째 시합의 마지막 밤. 축제가 공포로 뒤바뀌고 돌아오지 않는 사람을 기다리는 시간이 길어진다.',options:[
      {id:'comfort',label:'돌아온 이들을 돕고 소식을 확인한다',intent:'실제 목격·증언만 믿는다.',delta:{harry:1},flags:{goblet_end:'comfort'},offscreen:'볼드모트 부활의 구체적 경위는 직접 확인한 인물만 알고 있다.'},
      {id:'investigate',label:'현장의 이상한 조짐을 조사한다',intent:'기록과 증인을 찾는다.',delta:{},flags:{goblet_end:'investigate'},offscreen:'마법부의 정치적 대응은 독립적으로 발생한다.'}]},
    {id:'phoenix_decree',year:5,date:'1995-09-04',slot:1,kind:'plot',title:'새로운 교육령',background:'classroom',actors:['umbridge','harry','hermione'],intro:'마법부의 지침을 들고 온 엄브리지가 수업과 학생의 행동을 통제하기 시작한다.',options:[
      {id:'resist',label:'공개적으로 규정의 문제를 제기한다',intent:'실제 징계 위험을 감수한다.',delta:{umbridge:-2,harry:1},flags:{phoenix:'resist'},offscreen:'학생들 사이에 당신의 행동이 알려진다.'},
      {id:'caution',label:'의도를 숨기고 정보부터 모은다',intent:'조용히 자료를 기록한다.',delta:{},flags:{phoenix:'caution'},offscreen:'통제는 다른 학생들에게도 적용된다.'}]},
    {id:'phoenix_department',year:5,date:'1996-06-18',slot:3,kind:'plot',title:'마법부에서 온 불길한 소식',background:'corridor',actors:['harry','albus','mcgonagall'],intro:'한밤중 마법부에 관한 불길한 소식이 학교로 전해진다.',options:[
      {id:'help',label:'믿을 수 있는 사람들을 지원한다',intent:'현재 위치와 지식으로 가능한 범위에서만 행동한다.',delta:{harry:1},flags:{phoenix_end:'help'},offscreen:'마법부 내부의 실제 사건을 억지로 목격하지 않는다.'},
      {id:'listen',label:'정보를 확인하고 혼란을 막는다',intent:'확인되지 않은 사망·생존 정보를 사실처럼 확정하지 않는다.',delta:{},flags:{phoenix_end:'listen'},offscreen:'기사단의 대응은 독립적으로 이어진다.'}]},
    {id:'prince_secret',year:6,date:'1996-09-08',slot:2,kind:'person',title:'말포이가 숨긴 것',background:'corridor',actors:['malfoy','snape'],intro:'여성 말포이는 전과 다르게 행동한다. 교복 뒤에 감춘 사정과 가족의 압박을 누구에게도 쉽게 털어놓지 않는다.',options:[
      {id:'reach',label:'억지로 캐묻지 않고 다가간다',intent:'1~5학년의 관계 기록대로 말포이가 신뢰하거나 경계하도록 한다.',delta:{malfoy:1},flags:{prince:'approached'},offscreen:'말포이는 자신의 임무를 혼자 감당하려는 선택을 계속한다.'},
      {id:'investigate',label:'수상한 행동을 객관적으로 조사한다',intent:'증거 없는 의심을 확정 사실로 바꾸지 않는다.',delta:{malfoy:-1},flags:{prince:'investigate'},offscreen:'다른 학생들도 평소와 달라진 말포이를 느끼기 시작한다.'}]},
    {id:'prince_tower',year:6,date:'1997-06-12',slot:3,kind:'plot',title:'천문탑의 밤',background:'astronomy',actors:['malfoy','snape','albus'],intro:'호그와트의 안전이 흔들리는 밤. 누군가의 선택이 전쟁의 시작을 알릴 수 있다.',options:[
      {id:'intervene',label:'지금까지 파악한 증거로 개입을 시도한다',intent:'선행 사건과 실제 관찰·실력이 부족하면 실패할 수 있다. 결과는 행동의 증거로 기록해야 한다.',delta:{},flags:{tower:'intervene_attempt'},offscreen:'지팡이 충성권과 생존 여부는 임의로 재작성하지 않는다.'},
      {id:'protect',label:'다른 학생들의 피난을 돕는다',intent:'구출과 생존을 우선한다.',delta:{},flags:{tower:'evacuation'},offscreen:'천문탑에서 벌어지는 핵심 선택은 별도의 인물들이 수행한다.'}]},
    {id:'hallows_school',year:7,date:'1997-09-02',slot:1,kind:'plot',title:'마법부의 학교 통제',background:'occupied_hogwarts',actors:['mcgonagall','neville','ginny'],intro:'정권이 바뀐 뒤 호그와트에 새로운 통제가 내려온다. 해리 일행은 정규 수업에 없다. 남은 학생들은 협력, 저항, 은둔의 갈림길에 선다.',options:[
      {id:'resist',label:'신뢰하는 동료와 비밀리에 저항한다',intent:'실패하면 실제 처벌과 관계의 위험이 뒤따른다.',delta:{neville:2},flags:{hallows:'resist'},offscreen:'학교 밖 해리 일행은 자신들의 임무를 계속한다.'},
      {id:'hide',label:'주변 사람들의 안전을 먼저 지킨다',intent:'위험을 줄이되 다른 학생의 선택을 대신하지 않는다.',delta:{},flags:{hallows:'hide'},offscreen:'저항은 다른 학생들을 통해 이어질 수 있다.'},
      {id:'comply',label:'공식 통제 안에서 살아남을 방법을 찾는다',intent:'협력이 가져올 도덕적·관계적 대가를 직면한다.',delta:{},flags:{hallows:'comply'},offscreen:'서로 다른 선택을 한 친구들이 멀어질 수 있다.'}]},
    // Optional perspectives inside the school during the gaps in year seven.
    // Route markers record a choice with scene evidence, never a guaranteed rescue.
    {id:'linen_bell',year:7,date:'1997-10-23',slot:2,kind:'life',title:'빨랫줄 끝의 작은 종',
      background:'school_laundry',actors:['padma','seamus'],
      opening:'갓 삶은 천 냄새가 난다. 등잔 옆에는 둘둘 만 붕대 여섯 개. 문빗장에서 이어진 붉은 실이 팽팽해지자 물 끓는 소리 사이로 종이 한 번 울린다.',
      intro:'세탁실 당번이 종을 손으로 감싸 소리를 죽인다. “복도에 누가 있어. 붕대를 기다리는 애도 저쪽에 있고.” 파드마는 시트 한쪽을 들고, 시무스는 안쪽 계단을 살핀다.',
      options:[
        {id:'linen',label:'시트를 접는 척하며 붕대 바구니를 맡는다',intent:'당번과 짐을 나누려 한다. 복도에서 기다리는 사람이 누구인지 먼저 확인한다.',flags:{linen_role:'basket'},offscreen:'안쪽 계단을 살피던 학생이 복도에 귀를 기울인다.'},
        {id:'bell',label:'문 곁에 남아 종소리를 구분할 방법을 찾는다',intent:'시무스와 함께 문이 조금 열릴 때와 활짝 열릴 때 소리의 차이를 알아본다.',flags:{linen_role:'signal'},offscreen:'당번은 건넬 짐을 챙긴다.'}]},
    {id:'linen_roll',year:7,date:'1998-01-15',slot:1,kind:'life',title:'한 사람 몫의 빈자리',
      background:'library',actors:['parvati','padma'],
      opening:'도서관 반납대 밑으로 찬바람이 샌다. 책 한 권이 툭 떨어지고, 갈피에서 식권 일곱 장이 흩어진다. 구석에 모인 학생은 여섯이다.',
      intro:'파르바티가 마지막 식권을 엎어 놓는다. “이 사람한테 줄 빵은 어쩌지? 이름을 말하면 여길 모르는 사람도 알게 돼.” 건너편 책장 사이에서 의자 끄는 소리가 난다.',
      options:[
        {id:'find',label:'빈자리의 주인을 아는 사람과 직접 만나기로 한다',intent:'이름을 큰 소리로 부르지 않고 빈자리의 사정을 물어본다.',flags:{linen_contact:'person'},offscreen:'파드마는 식권을 걷어 접는다.'},
        {id:'bundle',label:'일곱 번째 몫을 따로 싸서 맡길 곳을 알아본다',intent:'먹을 것을 전하되 누구의 몫인지 적지 않을 장소를 의논한다.',flags:{linen_contact:'parcel'},offscreen:'도서관에서 나온 학생들의 저녁 점호가 다가온다.'}]},
    {id:'linen_stairs',year:7,date:'1998-04-24',slot:2,kind:'life',title:'세탁실 문 너머',
      background:'school_laundry',actors:['seamus','parvati'],
      opening:'세탁실 돌바닥에 발자국이 두 줄 나 있다. 하나는 바깥 계단에서 들어오다 끊겼고, 다른 하나는 그 자리에 오래 서 있던 모양이다. 이번엔 종이 울리지 않는다.',
      intro:'문 너머에서 목소리가 들린다. “내일 여길 비우래. 아직 내려와야 할 애들이 있는데.” 파르바티가 불빛을 가리고 대답을 기다린다.',
      options:[
        {id:'stairs',label:'직접 계단 위를 살피고 돌아올 길을 확인한다',intent:'어떤 구간까지 실제로 다녀올 수 있는지 확인해 동료에게 알린다.',flags:{linen_exit:'stairs'},offscreen:'아래에 남은 학생들은 인원을 다시 센다.'},
        {id:'wait',label:'등잔 옆을 만날 자리로 정하고 뒤처진 사람을 기다린다',intent:'누구를 얼마나 기다릴지 의논한다. 남은 시간이 줄어드는 동안 복도의 소리를 듣는다.',flags:{linen_exit:'lamp'},offscreen:'먼저 떠난 학생들은 다른 길을 알아본다.'}]},
    {id:'battle_of_hogwarts',year:7,date:'1998-05-02',slot:3,kind:'plot',title:'호그와트 최후의 밤',background:'hogwarts_battle_courtyard',actors:['neville','mcgonagall','malfoy','harry'],intro:'학교로 전쟁이 몰려온다. 모든 사람의 운명과 지난 7년의 선택이 한밤에 모인다.',options:[
      {id:'defend',label:'학교를 지키는 사람들과 함께 싸운다',intent:'능력과 관계에 맞는 역할을 맡으며 누구의 생존도 보장하지 않는다.',delta:{neville:2},flags:{finale:'defend'},offscreen:'해리의 최종 대결은 이 세계의 기존 인과를 따른다.'},
      {id:'save',label:'전쟁 속에서 소중한 사람을 구한다',intent:'지난 7년간 실제로 맺은 관계와 위험을 기준으로 특정 인물을 돕는다.',delta:{},flags:{finale:'save'},offscreen:'다른 전투 구역도 독립적으로 진행된다.'},
      {id:'separate',label:'전장 밖으로 사람들을 대피시킨다',intent:'대피와 보호를 맡으며 결과에 책임진다.',delta:{},flags:{finale:'evacuate'},offscreen:'성의 다른 구역 전투는 당신이 없이도 벌어진다.'}]}
  ].concat((schoolYear?.transitions||[]).map(event=>({...event,kind:'aftermath',actors:[],options:[]})))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot);
  const EVENT_BY_ID = Object.fromEntries(EVENTS.map(e => [e.id,e]));
  // Alternate outcome for a successfully sealed sixth-year cabinet.
  // The original funeral cannot replay if Dumbledore is still alive.
  const ALT_EVENTS = {
    tower_survival_morning:{
      id:'tower_survival_morning',year:6,date:'1997-06-13',slot:1,kind:'aftermath',
      title:'봉쇄 다음 날의 호그와트',background:'great_hall',
      actors:['albus','mcgonagall','malfoy','snape'],
      intro:'천문탑에서의 침입 시도가 좌절된 다음 날, 덤블도어는 살아 있다. 교직원들은 밤새 봉쇄한 경로를 조사하고 학생들 사이에는 서로 다른 소문이 퍼진다. 누구를 탓할지, 무엇을 공개할지 아직 정해지지 않았다.',
      options:[
        {id:'report',label:'교수진에게 지난밤 확보한 증거와 경위를 보고한다',
         intent:'정확히 확인한 침입 경로와 조사를 보고한다. 증인이 보지 못한 일은 덧붙이지 않는다.',
         delta:{mcgonagall:2},flags:{tower_aftermath:'reported'},
         offscreen:'교수진이 보안 절차를 강화하며 감시망을 재정비한다.'},
        {id:'malfoy',label:'말포이와 따로 대화해 그가 내린 선택을 듣는다',
         intent:'강압적으로 비밀을 캐묻지 않고 그가 책임을 어떻게 받아들이는지 확인한다.',
         delta:{malfoy:1},flags:{tower_aftermath:'malfoy'},
         offscreen:'학교의 조사와 말포이 가족의 압박은 계속된다.'},
        {id:'school',label:'불안해하는 학생들의 일상 회복을 돕는다',
         intent:'기숙사 학생들이 밤새 겪은 공포를 덜고 새 일정에 적응하도록 돕는다.',
         delta:{neville:1},flags:{tower_aftermath:'student_support'},
         offscreen:'교수진과 기사단은 침입 시도의 책임자를 추적한다.'}
      ]
    }
  };
  // Long quiet stretches are condensed into occasional personal scenes,
  // not simulated day-by-day. Reconstructed from the date after a reload.
  function dayISO(date, delta) {
    const t = new Date(date+'T00:00:00Z');
    t.setUTCDate(t.getUTCDate()+delta);
    return t.toISOString().slice(0,10);
  }
  function dayGap(a,b) { return Math.round((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000); }
  const housePeers = {
    '그리핀도르':['parvati','lavender','dean','seamus','neville','hermione','ron','harry'],
    '레번클로':['padma','terry','anthony','michael'],
    '슬리데린':['daphne','millicent','pansy','blaise','theodore','goyle','crabbe','malfoy'],
    '후플푸프':['hannah','susan','justin','ernie']
  };
  // The player progresses with the 1991 intake. Sharing a classroom across
  // houses is independent of sharing a library or a team across years.
  const cohort=Object.values(housePeers).flat();
  const absentInSeventh=new Set(['harry','ron','hermione','dean','justin']);
  const lessonRooms=new Set(['classroom','potions','divination_classroom']);
  const sharedRooms=new Set(['quidditch','hogwarts_grounds','astronomy','hogwarts_courtyard','hagrid_hut','dueling']);
  const school=globalThis.PandoraHogwartsMagic||
    (typeof require==='function'?require('./magic.js'):null);
  function inCohort(date,id){
    if(id==='deen')id='dean';
    return cohort.includes(id)&&(date<'1997-09-01'||!absentInSeventh.has(id));
  }
  function classPeriod(hp){
    return hp.slot<=1 && (school?.schoolDay?!!school.schoolDay(hp.date):
      ![0,6].includes(new Date(hp.date+'T12:00:00Z').getUTCDay()));
  }
  // A pitch is also a classroom during flying lessons. Ordinary team
  // practice, appointments and the champions' wand inspection are not lessons.
  function regularLesson(hp,room,input=''){
    if(!hp?.date||(!lessonRooms.has(room)&&!sharedRooms.has(room)))return false;
    const active=hp.world?.active?.id;
    if(active){
      const event=getEvent(active,hp.world);
      if(event?.background===room){
        if(event.kind==='person'||['b04c18','b05c29','b03c22'].includes(active))return false;
        // Scripted lessons can be scheduled on weekends. Matches and the
        // Triwizard tasks at shared venues take priority over the timetable.
        if(event.kind==='chapter'||event.kind==='plot')return lessonRooms.has(room);
      }
    }
    if(!classPeriod(hp))return false;
    const text=String(input).split('\n\n[')[0];
    if(/^(?:방과\s*후|수업\s*(?:후|끝나고|끝난\s*뒤))/.test(text)||/동아리\s*(?:모임|활동)/.test(text))return false;
    if(lessonRooms.has(room))return true;
    if(/(?:비행|약초학|마법\s*생물\s*돌보기|천문학|결투|방어술)\s*(?:첫\s*)?(?:수업|실습|시간)/.test(text))return true;
    if(!['quidditch','hogwarts_grounds','astronomy'].includes(room))return false;
    if(/퀴디치\s*(?:팀\s*)?(?:경기|연습|훈련|시합|선발)/.test(text))return false;
    if(!school?.valid(hp.magic))return false;
    const subject=school.agenda(hp.magic,hp.date).find(row=>row.slot===hp.slot)?.unit?.subject;
    return room==='astronomy'?subject==='astronomy':room==='quidditch'?subject==='flying':
      ['flying','herbology','care_beasts'].includes(subject);
  }
  function lessonRoster(hp,room,cards,input){
    if(!regularLesson(hp,room,input))return null;
    const excluded=new Set(),labels=new Set();
    for(const [id,card] of Object.entries(cards)){
      if(!/호그와트 학생|방문 학교 학생/.test(card.role)||inCohort(hp.date,id))continue;
      excluded.add(id);
      labels.add(card.name);
      const first=card.name.split(' ')[0];
      if(first.length>1)labels.add(first);
    }
    if(excluded.has('wood'))labels.add('우드');
    if(excluded.has('selwyn'))labels.add('셀윈');
    const allows=id=>!excluded.has(id)&&!labels.has(id);
    const peers=cohort.filter(id=>inCohort(hp.date,id)&&cards[id]);
    const year=school?.schoolYear(hp.date);
    const prompt='\n[정규 수업 출석 범위] '+(year?year+'학년, ':'')+'1991년 입학 동기만 수강한다. 기숙사 합반도 같은 학년이다. '
      +'수강 가능한 학생 ID는 '+peers.join(', ')+'. 이 명단이 모두 출석했다는 뜻은 아니다. '
      +'교수는 수업을 진행할 수 있다. 다른 학년·방문 학생과 팀 주장은 대화의 화제로만 언급하고 교실·실습장에 등장시키거나 발언·시범·참관시키지 않는다. '
      +'직전 장소의 동행이나 과거의 만남은 출석 근거가 아니다. 비행 수업과 퀴디치 팀 훈련을 구분한다.\n';
    // Remove a direct entrance/action, never a mere mention of another student.
    // Use the same sentence boundaries on partial and complete narration.
    const names=[...labels].filter(s=>/^[가-힣 ]+$/.test(s)).join('|');
    const subject=names&&new RegExp('(?:^|\\s)(?:'+names+')(?:\\s*선배)?[이가은는]\\s*');
    function inClass(sentence){
      const match=subject&&subject.exec(sentence);
      if(!match||/어제|지난|떠올|기억|소문|교실\s*밖|수업\s*후|않았|없었|[?？]/.test(sentence))return false;
      const action=sentence.slice(match.index+match[0].length);
      return /^(?:.{0,22}?(?:교실|실습실|문을|수업에|교탁|실습대|옆자리).{0,15}?)?(?:들어왔|들어온|나타났|나타난|참석했|앉았|앉는|다가왔|다가온|손을\s*들었|일어섰|시범을\s*보였|말했|대답했)다[.!。！…]/.test(action);
    }
    const clean=text=>text.replace(/[^.!?。…！？\n]+[.!?。…！？]*/g,sentence=>inClass(sentence)?'':sentence);
    function guard(scene,cgs){
      let changed=false;
      for(const key of ['dialogue','dialogues']){
        if(!Array.isArray(scene[key]))continue;
        const original=scene[key];
        scene[key]=original.flatMap(line=>{
          if(!line)return [];
          const speaker=String(line.speaker||'').trim();
          if(!line.isPlayer&&!line.isPlayerLine){
            if(!allows(line.char_id)||!allows(speaker))return [];
            if(!line.char_id&&/^(?:나레이터|내레이션|서술자)?$/.test(speaker)&&typeof line.text==='string'){
              const text=clean(line.text);
              if(text!==line.text){line={...line,text};changed=true;}
              if(!line.text.trim())return [];
            }
          }
          if(Array.isArray(line.onstage)&&!line.onstage.every(allows)){
            changed=true;
            return [{...line,onstage:line.onstage.filter(allows)}];
          }
          return [line];
        });
        if(scene[key].length!==original.length)changed=true;
      }
      for(const key of ['narration','narrationPartial']){
        if(typeof scene[key]!=='string')continue;
        const text=clean(scene[key]);
        if(text!==scene[key]){scene[key]=text;changed=true;}
      }
      if(typeof scene.cg==='string'&&!allows(cgs?.[scene.cg]?.actor||scene.cg.split('/')[0])){
        scene.cg=null;changed=true;
      }
      return changed;
    }
    return {allows,guard,prompt,activity:lessonRooms.has(room)?activities[room]:activities.classroom};
  }
  const places = {library:'도서관',classroom:'교실',potions:'마법약 교실',hogwarts_courtyard:'안뜰',great_hall:'대연회장',quidditch:'퀴디치 경기장',corridor:'복도'};
  const meetingPlaces={...places,astronomy:'천문탑',hagrid_hut:'해그리드의 오두막',
    gryffindor_common_room:'그리핀도르 공용실',slytherin_common_room:'슬리데린 공용실',
    ravenclaw_common_room:'레번클로 공용실',hufflepuff_common_room:'후플푸프 공용실'};
  const meetingPlaceIds=Object.keys(meetingPlaces).sort((a,b)=>meetingPlaces[b].length-meetingPlaces[a].length);
  function meetingPlace(text) {
    if(/해그리드(?:의)?\s*오두막/.test(text))return 'hagrid_hut';
    return meetingPlaceIds.find(key=>text.includes(meetingPlaces[key]))
      || (/벽감/.test(text)?'corridor':undefined);
  }
  function meetingSlot(text) {
    if(/밤|야간/.test(text))return 3;
    if(/저녁|방과\s*후/.test(text))return 2;
    if(/오후|점심|수업\s*후/.test(text))return 1;
    if(/아침|오전/.test(text))return 0;
    return null;
  }
  function travelDestination(input) {
    const text=String(input||'').split('\n')[0];
    if(!text||text.startsWith('[')||/내일|모레|다음\s*주|나중에|할까|갈까|가자|갈래|갈게|갈\s*거|가지\s*(않|마)|못\s*가|[?？]/.test(text))return null;
    for(const [id,name] of Object.entries(places).sort((a,b)=>b[1].length-a[1].length)){
      const tail=text.split(name).at(-1);
      if(tail!==text&&/^(?:으?로|에|에다)?\s*(?:들어(?:간다|가서|갔다)|향(?:한다|했다|해)|간다|갔다|가서|이동(?:한다|했다)|들(?:른다|렀다))/.test(tail))return id;
    }
    return null;
  }
  const activities = {
    library:'자료를 찾거나 빌린 책을 돌려주러 온 학생',
    classroom:'같은 수업에서 과제를 나눠 맡을 수 있는 짝',
    divination_classroom:'같은 학년의 점술 수강생',
    potions:'같은 실습대에서 재료와 도구를 쓰는 학생',
    hogwarts_courtyard:'다음 수업 사이에 쉬거나 친구를 만나러 나온 학생',
    great_hall:'식사와 기숙사 소식을 나누러 온 학생',
    common_room:'같은 기숙사에서 과제나 개인 용무를 보는 학생',
    quidditch:'훈련이나 경기 준비를 하러 온 선수'
  };
  function socialRoom(bg) {
    return /common_room$/.test(bg) ? 'common_room' : bg;
  }
  function classmates(hp,bg) {
    const room=socialRoom(bg),home=housePeers[hp.house==='래번클로'?'레번클로':hp.house];
    const year=Number(hp.date.slice(0,4))-(hp.date.slice(5,7)>='09'?1990:1991);
    if(!home||!activities[room]||year<1||year>7||['07','08'].includes(hp.date.slice(5,7)))return [];
    if(lessonRooms.has(room)){
      if(!classPeriod(hp)||(room==='divination_classroom'&&year<3))return [];
      const students=room==='potions'
        ? home.concat(hp.house==='그리핀도르'?housePeers['슬리데린']:hp.house==='슬리데린'?housePeers['그리핀도르']:[])
        : cohort;
      return students.filter(id=>inCohort(hp.date,id));
    }
    if(room==='quidditch')return year<=3?['angelina','katie','alicia','wood','cho']:year<=6?['ginny','katie']:['ginny'];
    if(room==='common_room' && bg!=='common_room'){
      const homes={'그리핀도르':'gryffindor','슬리데린':'slytherin','후플푸프':'hufflepuff','래번클로':'ravenclaw','레번클로':'ravenclaw'};
      if(!bg.startsWith(homes[hp.house]+'_'))return [];
    }
    if(room==='common_room')return home;
    const common=cohort.slice();
    if(year<=3)common.push('wood','penelope','percy');
    if(year<=5)common.push('angelina','alicia','fred','george');
    if(year<=6)common.push('cho','katie');
    if(year>=2)common.push('ginny','luna');
    return common;
  }
  function socialKey(hp,bg) {
    return [hp.date,hp.slot,bg,hp.world?.active?.id||'',hp.world?.active?.choice||''].join('/');
  }
  function nearby(hp,bg,eligible,input) {
    const outdoorClass=!lessonRooms.has(bg)&&regularLesson(hp,bg,input);
    const day=Math.floor(Date.parse(hp.date+'T00:00:00Z')/86400000),room=outdoorClass?'classroom':socialRoom(bg);
    const inTerm=hp.date>='1991-09-01'&&!['07','08'].includes(hp.date.slice(5,7));
    const friday=new Date(hp.date+'T12:00:00Z').getUTCDay()===5;
    let scheduled;
    if(!outdoorClass && inTerm && hp.date<'1994-07-01' &&
       ((hp.slot<=1 && bg==='hogwarts_grounds') || (hp.slot===3 && bg==='night_garden'))) scheduled='hopkins';
    if(inTerm && hp.date<'1993-07-01' &&
       ((hp.slot<=1 && bg==='corridor') || (hp.slot===3 && friday && bg==='classroom'))) scheduled='selwyn';
    if(scheduled){
      const seen=hp.world?.seenAt;
      return eligible(scheduled) && (seen?.period!==hp.date+'/'+hp.slot || !seen.rooms[scheduled] || seen.rooms[scheduled]===bg) ? [scheduled] : [];
    }
    if(hp.slot===3&&room!=='common_room')return [];
    const periods=['library','hogwarts_courtyard','common_room','great_hall','quidditch'];
    const weekday=[1,2,3,4,5].includes(new Date(hp.date+'T12:00:00Z').getUTCDay());
    const peers=classmates(hp,outdoorClass?'classroom':bg).filter(id=>{
      if(hp.date>='1997-09-01'&&absentInSeventh.has(id))return false;
      const seed=Array.from(id).reduce((n,ch)=>(n*31+ch.charCodeAt(0))>>>0,0);
      const block=day+seed+hp.slot*3;
      const studying=weekday&&hp.slot<=1&&block%3!==0;
      const where=studying?(block%2?'classroom':'potions'):hp.slot===3?'common_room':periods[block%periods.length];
      return where===(room==='divination_classroom'?'classroom':room);
    });
    if(!peers.length)return [];
    const index=(day+hp.slot+bg.length)%peers.length;
    const count=room==='library'&&peers.length>1&&(day+hp.slot)%2===0?2:1;
    const seen=hp.world?.seenAt;
    return peers.slice(index).concat(peers.slice(0,index)).slice(0,count).filter(id=>eligible(id)&&
      (seen?.period!==hp.date+'/'+hp.slot||!seen.rooms[id]||seen.rooms[id]===bg));
  }
  function directAddress(text,cards) {
    const ids=[];
    for(const [id,card] of Object.entries(cards)) {
      const words=String(card.name||'').split(/\s+/);
      const aliases=[card.name,words[0]];
      if(['crabbe','goyle','malfoy','snape','mcgonagall'].includes(id))aliases.push(words.at(-1));
      if(aliases.some(name=>name && text.split(name).slice(1).some(tail=>/^(?:[아야](?:[,!！?？\s]|$)|\s*[,!！?？]|(?:에게|한테)(?:\s|$)|$)/.test(tail))))ids.push(id);
    }
    return ids;
  }
  function socialDate(text,today) {
    const explicit=/(\d{1,2})월\s*(\d{1,2})일/.exec(text);
    if(explicit){
      const date=today.slice(0,4)+'-'+explicit[1].padStart(2,'0')+'-'+explicit[2].padStart(2,'0');
      if(!Number.isFinite(Date.parse(date))||dayISO(date,0)!==date)return null;
      return date<today?String(+today.slice(0,4)+1)+date.slice(4):date;
    }
    if(/모레/.test(text))return dayISO(today,2);
    if(/내일/.test(text))return dayISO(today,1);
    if(/오늘|이따/.test(text))return today;
    const week=/(다음\s*주\s*)?([일월화수목금토])요일/.exec(text);
    if(week){
      const now=(new Date(today+'T12:00:00Z').getUTCDay()+6)%7, target='월화수목금토일'.indexOf(week[2]);
      return dayISO(today,week[1]?7-now+target:(target-now+7)%7||7);
    }
    if(/다음\s*주/.test(text))return dayISO(today,7);
    return null;
  }
  function commitSocialTurn(hp,bg,data,userText,turn,cards) {
    const world=hp.world;
    if(!valid(world))return;
    const lines=(Array.isArray(data.dialogue)?data.dialogue:[]).filter(x=>x&&typeof x.text==='string');
    const actors=[...new Set(lines.flatMap(x=>[x.char_id,...(Array.isArray(x.onstage)?x.onstage:[])]))].filter(id=>Object.hasOwn(cards,id));
    const key=socialKey(hp,bg);
    const previous=world.conversation?.key===key?world.conversation:null;
    const priorOffers={...previous?.offers};
    if(Object.hasOwn(cards,previous?.offer?.actor) && !Object.hasOwn(priorOffers,previous.offer.actor))
      priorOffers[previous.offer.actor]=previous.offer.text;
    const offerActors=Object.keys(priorOffers);
    const addressed=offerActors.length?directAddress(String(userText||''),cards):[];
    const offers={...priorOffers};
    world.conversation={key,actors:(actors.length?actors:previous?.actors||[]).slice(-7)};
    const period=hp.date+'/'+hp.slot;
    if(world.seenAt?.period!==period)world.seenAt={period,rooms:{}};
    for(const id of actors)world.seenAt.rooms[id]=bg;
    const known=(world.appointments||[]).filter(p=>world.active?.id===p.id||world.pending?.id===p.id||
      p.date>hp.date||(p.date===hp.date&&(p.anyTime||p.slot>=hp.slot)));
    for(const line of lines){
      const actor=line.char_id;
      if(!Object.hasOwn(cards,actor)||typeof userText!=='string'||userText.startsWith('['))continue;
      const prior=addressed.includes(actor)||(!addressed.length&&offerActors.length===1)?priorOffers[actor]:'';
      if(/할래|볼래|만날래|만날까|모일까|어때|만나자|하자|보자/.test(line.text)&&socialDate(line.text,hp.date)&&meetingPlace(line.text))
        offers[actor]=line.text.slice(0,240);
      const candidate=line.appointment||{};
      const quote=candidate.playerQuote;
      const note=quote===undefined||(typeof quote==='string'&&quote.trim()&&userText.includes(quote))?candidate:{};
      const playerQuote=note.playerQuote||userText;
      const priorPlans=known.filter(p=>p.actor===actor&&![world.active?.id,world.pending?.id].includes(p.id));
      const keep=/취소(?:하|되)지\s*(?:마|않|말)|취소\s*안/.test(playerQuote);
      if(!note.close&&priorPlans.length===1&&
          ((!keep&&/약속.{0,12}취소|약속.{0,12}못\s*가/.test(playerQuote)&&/알겠|취소|다음에/.test(line.text))||
           (/책.{0,16}(돌려|반납)/.test(playerQuote)&&/고마워|받았/.test(line.text)&&/책/.test(priorPlans[0].quote)))){
        known.splice(known.indexOf(priorPlans[0]),1);
        continue;
      }
      if(note.close){
        const old=known.find(p=>p.id===note.close&&p.actor===actor);
        if(!keep && old && ![world.active?.id,world.pending?.id].includes(old.id) && /취소|다음에|돌려|반납|고마워|받았/.test(line.text))known.splice(known.indexOf(old),1);
        continue;
      }
      if(!keep&&/거절|못\s*(가|만나)|안\s*(가|갈|만나)|싫어|취소/.test(userText+' '+line.text)){
        delete offers[actor];
        continue;
      }
      if(keep)continue;
      const handoff=line.text.replace(/“[^”]*”|"[^"]*"|‘[^’]*’/g,'').match(/[^.!?？\n]+[.!?？]?/g)?.find(sentence=>
        !/[?？]|만약|아마|된다면|시간이\s*되면|(?:못|안)\s*(?:챙겨|준비해|놔|놓|남겨)/.test(sentence)&&
        /(?:(?:챙겨|준비해|놓아|놔|남겨|숨겨|넣어)\s*둘\s*(?:테니|게|거야)|(?:놓|남기|숨기|두)(?:을)?\s*(?:게|겠|테니)|(?:놓고|두고)\s*갈게)/.test(sentence));
      if(handoff){
        if(/(?:하지|놓지|두지|챙기지)\s*마/.test(userText))continue;
      }else{
        if(!/만나|보자|볼래|빌|돌려|반납|연습|가자|같이|좋아|그래|약속|갈게|알겠|그러자|하자|^응/.test(playerQuote.trim()))continue;
        if(/[?？]|할래|어때|만약|아마|시간이\s*되면/.test(line.text)||
           !/만나|보자|(?:거기서|그때)\s*봐|갈게|기다리고\s*있을게|기다릴게|가져올게|돌려줄게|하자|좋아|그러자|약속/.test(line.text))continue;
      }
      const evidence=[handoff||line.text,playerQuote,prior].filter(Boolean);
      const place=evidence.map(meetingPlace).find(Boolean);
      const date=evidence.map(t=>socialDate(t,hp.date)).find(Boolean);
      // An agreed day without a time is an all-day errand. Same-day vague
      // invitations lack a future time and should remain ordinary dialogue.
      const agreedSlot=evidence.map(meetingSlot).find(Number.isInteger);
      const slot=agreedSlot??(date>hp.date?1:null);
      if(!place||slot==null||!date||date>'1998-06-30'||dayGap(hp.date,date)>90||date<hp.date||(date===hp.date&&slot<=hp.slot))continue;
      delete offers[actor];
      if(known.some(p=>p.actor===actor&&p.date===date&&p.slot===slot&&p.place===place))continue;
      const id='meeting_'+turn+'_'+actor;
      if(known.some(p=>p.id===id)||world.finished[id])continue;
      known.push({id,actor,name:cards[actor].name,date,slot,anyTime:agreedSlot==null,place,
        ...(handoff?{handoff:true}:{}),quote:(prior||playerQuote).slice(0,120)+' / '+(handoff||line.text).trim().slice(0,120)});
    }
    if(known.length||world.appointments)world.appointments=known;
    if(Object.keys(offers).length)world.conversation.offers=offers;
  }
  function restoreLatestAppointments(hp,before,bg,data,userText,turn,cards) {
    if(!valid(hp.world)||!valid(before.world)||hp.date!==before.date||hp.slot!==before.slot)return;
    const scratch={...hp,world:{...hp.world,seenAt:null,conversation:before.world.conversation}};
    commitSocialTurn(scratch,bg,data,userText,turn,cards);
    const known=hp.world.appointments||[];
    const restored=(scratch.world.appointments||[]).filter(p=>p.id==='meeting_'+turn+'_'+p.actor&&
      !hp.world.calendarPassed?.includes(p.id)&&!known.some(old=>old.id===p.id));
    if(restored.length)hp.world.appointments=known.concat(restored);
  }
  function appointmentPlace(p) {
    return p.handoff && p.place==='corridor' && p.quote.includes('벽감') ? '복도 벽감' : meetingPlaces[p.place];
  }
  function meetingEvent(p) {
    const place=appointmentPlace(p);
    const intro=p.handoff
      ? place+'에 도착했다. '+p.name+'이 남겨두기로 한 물건이 있는지 확인할 수 있다. 당사자의 현장 참석이나 물건을 받은 결과는 자동 확정하지 않는다.'
      : place+'에 약속 상대인 '+p.name+'도 도착했다.';
    return {id:p.id,year:Number(p.date.slice(0,4))-(p.date.slice(5,7)>='09'?1990:1991),date:p.date,slot:p.slot,
      kind:'person',title:place+(p.handoff?' 물건 수령':' 약속')+' · '+p.name,actors:p.handoff?[]:[p.actor],background:p.place,
      intro:intro+' 지난 대화: “'+p.quote+'”',
      options:[]};
  }
  const errands={
    library:['도서관의 예약 도서','빌리려는 책이 한 권만 남아 대출 순서를 확인하고 있다.'],
    classroom:['다음 실습 준비','다음 수업의 짝 과제에서 어떤 부분을 맡을지 정하려 한다.'],
    hogwarts_courtyard:['안뜰에서의 연습','바람에 자꾸 빗나가는 주문을 연습하고 있다.']
  };
  function schoolEncounter(id) {
    const match=/^school_(\d{4}-\d{2}-\d{2})_(library|classroom|hogwarts_courtyard)_([a-z]+)_([a-z0-9_]+)$/.exec(id);
    if(!match)return null;
    const [,date,room,actor]=match, [title,task]=errands[room];
    // An older save can already point at a generated cross-year partner.
    // Preserve the event id and its history without staging that partner again.
    const known=room!=='classroom'||inCohort(date,actor);
    return {id,date,year:Number(date.slice(0,4))-(date.slice(5,7)>='09'?1990:1991),slot:1,kind:'life',title,
      actors:known?[actor]:[],background:room,intro:(known?'현장 인물 '+actor:'같은 학년 학생')+'의 용무: '+task+' 플레이어가 관여하지 않아도 자기 일을 이어간다.',
      options:[]};
  }
  function incidentCast(ev,choice){
    if(!ev)return [];
    if(ev.id==='first_invitations'){
      if(choice==='hermione')return ['hermione'];
      if(choice==='malfoy')return ['malfoy','crabbe','goyle'];
      if(choice==='alone')return [];
    }
    return ev.actors;
  }
  function routine(date, st) {
    const id='routine_'+date.replace(/-/g,'_');
    const i=(Number(date.replace(/-/g,''))+st.decisions.length)%3;
    const themes=[
      {title:'사라진 교실의 편지',bg:'library',actors:['hermione','malfoy'],
       intro:'도서관 한쪽에 이름이 적히지 않은 편지가 놓였다. 내용보다 중요한 것은 누가 그것을 먼저 발견했고 누구에게 말했는지다.',
       labels:['헤르미온느와 자료를 확인한다','말포이에게 편지를 보여준다','편지를 건드리지 않는다'],
       delta:[{hermione:1},{malfoy:1},{}],intent:['공개 문서와 실제 발신인을 구분한다','말포이는 경계하면서도 자기 판단으로 반응한다','학교의 다른 인물들이 이 편지를 처리한다']},
      {title:'기숙사의 작은 소문',bg:'common_room',actors:['malfoy','neville'],
       intro:'기숙사 사이에서 누군가의 실수에 관한 이야기가 퍼진다. 소문이 누구에게 불리하게 바뀌는지는 당신의 대응에 따라 달라진다.',
       labels:['당사자에게 직접 사실을 확인한다','소문을 확산시키지 말자고 제안한다','이번 소동에는 관여하지 않는다'],
       delta:[{neville:1},{malfoy:1},{}],intent:['몰래 듣지 말고 당사자에게 묻는다','기숙사 사이의 감정이 무엇인지 듣고 조정한다','소문을 다른 NPC가 독자적으로 정리한다']},
      {title:'늦은 오후의 연습',bg:'dueling',actors:['harry','hermione','neville'],
       intro:'그날의 연습에 초대받지 못한 학생도 있고, 먼저 찾아온 학생도 있다. 무슨 마법을 잘하고 못하는지는 누적된 연습과 준비로 갈린다.',
       labels:['친구들과 기초 마법을 연습한다','혼자 취약한 주문을 연습한다','연습 대신 주변 상황을 살핀다'],
       delta:[{harry:1,neville:1},{},{}],intent:['실패와 진전이 모두 있을 수 있는 훈련','꾸준히 연습하되 한 번에 고급 주문을 숙달하지 못한다','다른 학생들은 수업과 연습에 참여한다']}
    ];
    const x=themes[i];
    const year=Number(date.slice(0,4));
    const month=Number(date.slice(5,7));
    const schoolYear=Math.max(1,Math.min(7,month>=9?year-1990:year-1991));
    return {id,year:schoolYear,date,slot:1,kind:'life',title:x.title,
      background:x.bg,actors:x.actors,intro:x.intro,
      options:x.labels.map((label,j)=>({id:'path'+j,label,intent:x.intent[j],
        delta:x.delta[j],flags:{[id]:'path'+j},
        offscreen:'다른 학생들은 플레이어의 참여와 무관하게 자신들의 일정과 관계를 이어간다.'}))};
  }
  function getEvent(id, st) {
    if(typeof id==='string'&&id.startsWith('school_'))return schoolEncounter(id);
    const meeting=st.appointments?.find(p=>p.id===id);
    if(meeting)return meetingEvent(meeting);
    if (EVENT_BY_ID[id]) return EVENT_BY_ID[id];
    if (ALT_EVENTS[id]) return ALT_EVENTS[id];
    if (CHAPTER_CATALOG?.byId[id] && CHAPTER_CATALOG.byId[id].interactive)
      return CHAPTER_HELPER.eventFor(CHAPTER_CATALOG.byId[id],st);
    const m=/^routine_(\d{4})_(\d{2})_(\d{2})$/.exec(String(id||''));
    return m?routine(m[1]+'-'+m[2]+'-'+m[3],st):null;
  }
  function canPreempt(st) {
    return st.agency.broom_response==='investigated' && st.agency.clue_path==='records';
  }
  // Earned branches require preparations made in DIFFERENT earlier chapters;
  // a single improvised assertion cannot rewrite years of canonical history.
  function canCapturePettigrew(st) {
    return st.agency.dementor==='study' &&
      st.agency.chapter_b03c08==='inquire' &&
      st.agency.chapter_b03c13==='engage';
  }
  function canSealCabinet(st) {
    return st.agency.prince==='investigate' &&
      st.agency.chapter_b06c12==='inquire' &&
      st.agency.chapter_b06c18==='inquire';
  }
  function canGuardWand(st) {
    return st.agency.prince==='approached' &&
      (st.ties.malfoy||0)>=3 &&
      st.agency.chapter_b06c12==='engage';
  }
  function introFor(ev,st) {
    let intro=ev.intro;
    const first=st.agency.first_circle;
    if(ev.id==='winter_choice') {
      if(first==='hermione') intro+='\n\n말포이는 학기 초 모임에 오지 않았던 일을 아직 기억한다. 오늘의 제안 역시 온전히 호의적이지 않을 수 있다.';
      else if(first==='malfoy') intro+='\n\n말포이는 지난 모임에서 나눈 말을 기억한다. 초대가 있었다고 해서 신뢰가 완성된 건 아니다.';
      else if(first==='independent') intro+='\n\n두 사람 모두 당신이 첫 초대를 거절했던 일을 기억한다. 이번 만남은 새로 시작해야 한다.';
    }
    if(ev.id==='spring_duel') {
      const d=st.ties.malfoy||0,h=st.ties.hermione||0;
      if(d>h) intro+='\n\n말포이는 당신이 자신에게 조금 더 가까운 사람이라고 여긴다. 그 기대는 오늘 공개적으로 시험받는다.';
      else if(h>d) intro+='\n\n헤르미온느는 당신이 자신과 함께 조사했던 일을 기억한다. 말포이도 그때 당신의 선택을 잊지 않았다.';
      else intro+='\n\n누구에게도 쉽게 편을 들어 주지 않았던 선택이 되돌아온다.';
    }
    if(ev.id==='norbert_delivery' && st.agency.norbert==='letter')
      intro+=' 론과 의논했던 편지에 적혀 있던 신호다.';
    if(ev.id==='forest_warning'){
      if(st.agency.tower_errand==='detention')intro+=' 필치가 통금 위반 때 적어 둔 명단에서 당신의 이름도 부른다.';
      else intro+=' 필치는 손에 든 징계 명단을 펼친다.';
    }
    if(ev.id==='end_of_first_year') {
      if((st.ties.malfoy||0)>=3)intro+='\n\n말포이는 표현하지 않지만, 떠나기 전에 당신에게 따로 할 말이 있어 보인다.';
      if((st.ties.hermione||0)>=3)intro+='\n\n헤르미온느는 여러 번 함께 공부하거나 조사했던 일을 적어 두었다.';
    }
    if(ev.id==='hallows_school' && st.agency.tower==='sealed_cabinet')
      intro='마법부의 새 정권이 호그와트에 통제를 요구한다. 하지만 덤블도어는 살아 있고, 교수진과 학생들 사이에서는 누구의 명령을 따를지 논쟁이 벌어진다. 학교 전체가 이미 점령됐다고 가정할 수는 없다.';
    if(ev.id==='goblet_graveyard' && st.agency.pettigrew==='captured')
      intro+='\n\n페티그루가 구금되었으므로 원작 방식으로 그가 부활 의식을 집행할 수는 없다. 경기와 우승컵의 위험은 여전히 남지만 묘지에서 일어날 일은 전혀 다른 인과로 풀어야 한다.';
    if(ev.id==='prince_tower' && canSealCabinet(st))
      intro+='\n\n이전 학기 독이 든 물건들의 출처를 조사하며 모은 단서가 있다. 지금까지 준비한 경비 계획을 실행하면 숨어 있던 침입 경로를 봉쇄할 기회를 얻는다.';
    if(ev.id==='prince_tower' && canGuardWand(st))
      intro+='\n\n말포이와 오래 쌓아 온 신뢰, 위험 물품 수색 때 함께 익힌 대응이 있다. 그와 대치하는 순간 지팡이 소유권을 바꿀 수 있는 무장해제를 막을 기회가 생긴다.';
    if(ev.id==='prince_secret') {
      if((st.ties.malfoy||0)>=3)intro+='\n\n5년 전 첫 학기의 모임에서 시작된 신뢰가 있다면, 지금 그 흔적이 아주 작은 망설임으로 나타날 수 있다. 그렇다고 임무의 비밀을 바로 털어놓지는 않는다.';
      else if((st.ties.malfoy||0)<0)intro+='\n\n오래전의 냉담함을 말포이는 아직 기억한다. 당신이 그 비밀에 접근하려면 먼저 불신부터 넘어서야 한다.';
    }
    if(ev.id==='hallows_school' && st.agency.phoenix==='resist')
      intro+='\n\n엄브리지 시절 위험을 감수했던 학생들이 당신의 태도를 기억한다. 같은 사람들이 다시 도움을 청할 수도 있다.';
    if(ev.id==='linen_roll'){
      if(st.agency.linen_role==='basket')intro+=' 파드마가 반납대 아래의 빈 바구니를 가리킨다. “그날처럼 천을 덮을까?”';
      if(st.agency.linen_role==='signal')intro+=' 파드마가 책상 밑에서 실을 당기는 시늉을 한다. “가을에 그 종 말이야. 여기서도 쓸 수 있을까?”';
    }
    if(ev.id==='linen_stairs'){
      if(st.agency.linen_contact==='person')intro+=' “겨울에 네가 알아보려던 그 애 말이야.” 파르바티가 고개로 문을 가리킨다. “목소리가 닮지 않았어?”';
      if(st.agency.linen_contact==='parcel')intro+=' 파르바티가 일곱 번째 식권을 꺼낸다. “그때 물건 맡길 곳을 물었지? 저 계단 밑은 어떨까?”';
    }
    if(ev.id==='battle_of_hogwarts'){
      if(st.agency.linen_exit==='stairs')intro+=' 비어 있는 들것을 든 학생이 세탁실 쪽을 돌아본다. “그 계단, 지금도 지나갈 수 있을까?”';
      if(st.agency.linen_exit==='lamp')intro+=' 모퉁이에서 등잔 하나가 켜진다. “지난번처럼 여기서 뒤처진 사람을 기다릴까?”';
    }
    if(ev.opening)intro=ev.opening+'\n'+intro;
    return intro;
  }
  function optionsFor(ev,st) {
    const base=ev.options.map(x=>'▶ 선택 ['+ev.id+'] '+x.id+' — '+x.label);
    if(ev.id==='stone_finale' && canPreempt(st))
      base.push('▶ 선택 [stone_finale] preempt — 모은 단서로 교수진에게 먼저 진범을 밝힌다');
    if(ev.id==='pettigrew_crossroads' && canCapturePettigrew(st))
      base.push('▶ 선택 [pettigrew_crossroads] capture — 확보한 목격 증거와 루핀의 도움으로 페티그루를 구금한다');
    if(ev.id==='prince_tower' && canSealCabinet(st))
      base.push('▶ 선택 [prince_tower] seal_cabinet — 독극물 추적 기록으로 침입 통로를 찾아 미리 봉쇄한다');
    if(ev.id==='prince_tower' && canGuardWand(st))
      base.push('▶ 선택 [prince_tower] guard_wand — 말포이와 협력해 덤블도어의 무장해제를 저지한다');
    return base.concat(['▶ 선택 ['+ev.id+'] skip — 참여하지 않고 다음 사건으로 넘어간다']);
  }
  function selectedOption(ev,id,st) {
    if(ev.id==='stone_finale' && id==='preempt' && canPreempt(st))
      return {id:'preempt',label:'사전에 모은 단서로 교수진에게 진범을 밝힌다',
        intent:'퀴디치 경기에서 조사한 이상 징후와 도서관의 기록을 함께 제시한다. 그 증거를 바탕으로 교수들이 사건이 터지기 전에 움직이도록 설득한다. 다른 학생들 역시 자신의 판단대로 행동한다.',
        delta:{mcgonagall:3,hermione:2},flags:{stone_finale:'preempt'},
        offscreen:'교수들이 검증된 단서에 따라 학교의 의심스러운 교수를 미리 조사한다. 원작의 함정문 대면은 그대로 반복되지 않는다.'};
    if(ev.id==='pettigrew_crossroads' && id==='capture' && canCapturePettigrew(st))
      return {id,label:'루핀과 협력해 페티그루의 도주를 막고 구금한다',
        intent:'3학년에 확보한 초상화 목격자 진술·기숙사 침입 자료·루핀의 훈련을 활용해 관계자들과 협력한다. 페티그루가 탈출하지 못한 것이 확정된 뒤 시리우스의 혐의를 재심사하도록 정식 증거를 보존한다.',
        delta:{lupin:2,harry:2},flags:{pettigrew:'captured'},confirmedBySystem:true,
        offscreen:'페티그루는 구금되어 볼드모트에게 돌아가지 못한다. 원작 4권에서 페티그루가 준비하는 부활 의식은 그 형태로 성립할 수 없다.'};
    if(ev.id==='prince_tower' && id==='seal_cabinet' && canSealCabinet(st))
      return {id,label:'사전에 확보한 기록으로 침입용 장롱 통로를 봉쇄한다',
        intent:'사전에 기록된 저주 물품과 독극물 사건의 공통 경로를 교수에게 제시해 같은 날 밤 보안 절차를 실행한다. 장롱 경로가 차단되어 죽음을 먹는 자들이 그 방식으로 학교에 진입하지 못한다.',
        delta:{mcgonagall:2,malfoy:-2},flags:{tower:'sealed_cabinet'},confirmedBySystem:true,
        offscreen:'장롱을 이용한 침입이 차단되었으므로 원작 그대로 천문탑 습격과 스네이프의 행동을 되풀이할 수 없다. 관련 인과는 다른 세계선으로 진행된다.'};
    if(ev.id==='prince_tower' && id==='guard_wand' && canGuardWand(st))
      return {id,label:'말포이와의 신뢰를 바탕으로 덤블도어의 무장해제를 저지한다',
        intent:'장기간 쌓인 말포이와의 신뢰와 대응 경험을 활용해 그가 덤블도어를 무장해제하기 전에 개입하고 지팡이의 소유권 이전을 차단한다. 이후 말포이의 반응과 선택을 실제로 보여준다.',
        delta:{malfoy:1},flags:{tower:'guarded_wand'},confirmedBySystem:true,
        offscreen:'덤블도어의 지팡이가 원작처럼 말포이에게 넘어가지 않았다. 훗날 말포이를 제압하더라도 딱총나무 지팡이의 충성권이 해리에게 자동 승계되지 않는다.'};
    if(['preempt','capture','seal_cabinet','guard_wand'].includes(id))return null;
    if(id==='observe')
      return {id:'observe',label:'현장에서 사건이 진행되는 모습을 본다',
        intent:'공개된 상황과 지금 나타난 인물의 행동으로 사건을 시작한다. 플레이어의 행동·대사·태도를 대신 결정하지 않는다.',
        delta:{},flags:{},offscreen:'다른 장소에서도 관련 인물의 행동이 독립적으로 이어진다.'};
    if(id==='skip')return {id:'skip',label:'사건에 참여하지 않는다',intent:'사건 현장에 가지 않으며 직접 목격한 것으로 주장하지 않는다.',
      delta:{},flags:{},offscreen:'당신의 미참여와 무관하게 관련 인물들은 자신의 목적을 위해 행동했고 그 사건은 흘러갔다.'};
    return ev.options.find(x=>x.id===id);
  }
  function createState() {
    return { schemaVersion:1, finished:{}, active:null, pending:null, decisions:[],
      ties:{}, agency:{}, publicConsequences:[], lastTransition:null };
  }
  function valid(st) {
    return !!(st && st.schemaVersion===1 && st.finished && typeof st.finished==='object' &&
      st.ties && typeof st.ties==='object' && Array.isArray(st.decisions) &&
      Array.isArray(st.publicConsequences));
  }
  function ensure(st) { if(!valid(st)) throw new Error('Hogwarts world state invalid');return st; }
  function parseChoice(v) {
    const m=EVENT_CHOICE.exec(String(v||'').trim());
    return m ? {eventId:m[1],optionId:m[2]} : null;
  }
  function isNext(v) { return v===fastChoice || SCENE_NEXT.test(String(v||'').trim()); }
  function isFinish(v) { return SCENE_FINISH.test(String(v||'').trim()); }
  function fitSceneSlot(event,date,currentSlot){
    if(!event)return null;
    if(event.date===date && Number.isInteger(currentSlot) &&
       currentSlot>=0 && currentSlot<=3 && event.slot<currentSlot)
      return {...event,slot:currentSlot};
    return event;
  }
  // Calendar titles describe the occasion without revealing an unplayed outcome.
  const calendarTitles={
    norbert_hatching:'해그리드의 오두막과 용알',goblet_graveyard:'세 번째 과제 · 폐막식',
    b02c05:'개학날 버드나무 앞',b02c14:'병동에서 온 소식',b02c18:'교장실 앞 복도',
    b03c08:'그리핀도르 탑 입구',b03c09:'빗속의 퀴디치 경기',b03c13:'기숙사 야간 소동',
    b03c15:'퀴디치 결승전',b04c24:'예언자 일보의 새 기사',b05c25:'호그스미드의 인터뷰',
    b05c33:'금지된 숲의 길목',b06c08:'새 학기 마법약 교실',b06c18:'병동의 생일',
    b06c29:'천문탑 아래의 모임',b06c30:'호숫가의 의식',b07c30:'대연회장의 대치'
  };
  function calendarEvents(hp){
    const st=ensure(hp.world), rows=[];
    function add(ev,category,order=0){
      if(st.calendarPassed?.includes(ev.id))return;
      const done=!!st.finished[ev.id], isMeeting=category==='약속';
      const missed=ev.date<hp.date || (isMeeting && ev.date===hp.date && ev.slot<hp.slot && !ev.anyTime);
      rows.push({id:ev.id,date:ev.date,slot:ev.slot,title:calendarTitles[ev.id]||ev.title,
        category,order,done,anyTime:!!ev.anyTime,available:!done&&!missed&&ev.id!==st.pending?.id&&ev.id!==st.active?.id});
    }
    for(const ev of EVENTS){
      const linked=CHAPTER_CATALOG?.byMajor[ev.id]?.[0];
      add(ev,ev.schoolBoundary?'학사 일정':'주요 사건',linked?CHAPTER_CATALOG.byId[linked].chapter:0);
    }
    if(st.agency.tower==='sealed_cabinet')add(ALT_EVENTS.tower_survival_morning,'주요 사건');
    for(const c of CHAPTER_CATALOG?.upcoming||[]){
      if(!CHAPTER_HELPER.blockedByHistory(c,hp.canon))add(c,'원작 장면',c.chapter);
    }
    for(const p of st.appointments||[])add({...meetingEvent(p),anyTime:p.anyTime},'약속');
    return rows.sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot||a.order-b.order);
  }
  function calendarDestination(hp,date,id){
    if(!hp.house||hp.world.active||hp.world.pending||hp.world.epilogue||date<hp.date||
        date>'1998-06-30'||(date>'1998-05-02'&&!hp.world.finished.battle_of_hogwarts&&hp.date<='1998-05-02')||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    const parsed=new Date(date+'T00:00:00Z');
    if(!Number.isFinite(+parsed)||parsed.toISOString().slice(0,10)!==date)return null;
    const entries=calendarEvents(hp).filter(x=>x.date===date&&x.available);
    if(id==='after_school'){
      if(date!==hp.date||hp.slot>=2||entries.some(e=>e.slot<=2))return null;
      return {date,slot:2,freeDay:true,afterSchool:true};
    }
    const index=entries.findIndex(x=>x.id===id);
    if(id&&index<0)return null;
    if(!id&&(date<=hp.date||entries.length))return null;
    const event=id?getEvent(id,hp.world):{date,slot:0,freeDay:true};
    const boundary=EVENTS.find(e=>(e.schoolBoundary||e.id==='end_of_first_year')&&e.date>=hp.date&&
      !hp.world.finished[e.id]&&e.id!==event.id&&(e.date<event.date||e.date===event.date&&e.slot<event.slot));
    if(boundary)return {...fitSceneSlot(boundary,hp.date,hp.slot),intercepted:true};
    return {...fitSceneSlot(event,hp.date,hp.slot),passed:entries.slice(0,Math.max(index,0)).map(x=>x.id)};
  }
  function nextEvent(st, date, currentSlot, canonState, majorOnly=false, house=null) {
    ensure(st);
    // A manually skipped overdue event becomes a genuine off-screen event,
    // never an encounter the player retroactively attended.
    let upcoming=null;
    for (const ev of EVENTS) {
      if (st.calendarPassed?.includes(ev.id) || st.finished[ev.id] || (st.active && st.active.id===ev.id) ||
          (st.pending && st.pending.id===ev.id)) continue;
      if (ev.date < date) continue;
      upcoming=ev;break;
    }
    const alt=ALT_EVENTS.tower_survival_morning;
    if(st.agency.tower==='sealed_cabinet' && !st.calendarPassed?.includes(alt.id) && !st.finished[alt.id] &&
       st.active?.id!==alt.id && st.pending?.id!==alt.id && alt.date>=date &&
       (!upcoming||alt.date<=upcoming.date))upcoming=alt;
    let oneChapter=!majorOnly && CHAPTER_CATALOG && CHAPTER_HELPER &&
      CHAPTER_HELPER.nextPlayable(CHAPTER_CATALOG,st,date,upcoming,canonState);
    if(!oneChapter&&!majorOnly&&upcoming?.schoolBoundary==='awards'&&CHAPTER_CATALOG){
      const sameDay=CHAPTER_HELPER.nextPlayable(CHAPTER_CATALOG,st,date,null,canonState);
      if(sameDay?.date===upcoming.date&&sameDay.slot<upcoming.slot)oneChapter=sameDay;
    }
    let next=oneChapter||upcoming;
    if(house && !majorOnly && next && !next.schoolBoundary && !['07','08'].includes(date.slice(5,7)) && dayGap(date,next.date)>=14 &&
       !st.decisions.some(d=>d.id.startsWith('school_')&&d.id.endsWith('_'+next.id))){
      const when=dayISO(date,3), day=Math.floor(Date.parse(when+'T00:00:00Z')/86400000);
      const room=Object.keys(errands)[day%3], actor=nearby({date:when,slot:1,house},room,()=>true)[0];
      if(actor)next=schoolEncounter('school_'+when+'_'+room+'_'+actor+'_'+next.id);
    }else if(!house&&!oneChapter&&!majorOnly&&next&&dayGap(date,next.date)>65)next=routine(dayISO(date,45),st);
    const meeting=(st.appointments||[]).filter(p=>!st.calendarPassed?.includes(p.id)&&!st.finished[p.id]&&p.id!==st.active?.id&&p.id!==st.pending?.id&&
      (p.date>date||(p.date===date&&(p.anyTime||p.slot>=(currentSlot??0)))))
      .sort((a,b)=>a.date.localeCompare(b.date)||a.slot-b.slot)[0];
    if(meeting&&(!next||meeting.date<next.date||(meeting.date===next.date&&meeting.slot<=next.slot)))next=meetingEvent(meeting);
    return fitSceneSlot(next,date,currentSlot);
  }
  function offer(st, event) {
    ensure(st);
    if (!event || st.finished[event.id] || st.active || st.pending) return null;
    st.pending={id:event.id, offeredAt:event.date};
    return {id:event.id,title:event.title,date:event.date,slot:event.slot,kind:KIND[event.kind],
      background:event.background,intro:introFor(event,st),
      choices:optionsFor(event,st)};
  }
  function openingCastForInput(entry) {
    if (entry?.role !== 'user') return;
    if (Array.isArray(entry.openingCast)) return entry.openingCast;
    // Older saves store the director's invitation choice as a two-line receipt.
    const [header, action] = String(entry.content || '').split('\n', 2);
    const event = EVENTS.find(e => e.id === 'first_invitations');
    const option = event.options.find(o => o.id === 'malfoy');
    if ((header === '[호그와트 확정 장면: '+event.title+']' &&
         action === '사건 시점: '+event.date+'. 플레이어가 선택한 행동: '+option.label+'.') ||
        (header === '[호그와트 사건 진행 중 플레이어의 실제 개입] '+event.title &&
         action === '사용자가 직접 선택한 행동: '+option.label)) return option.openingCast;
  }
  function start(st, selected) {
    ensure(st);
    const choice=typeof selected==='string'?parseChoice(selected):selected;
    if(!choice||!st.pending||st.pending.id!==choice.eventId||st.active) return null;
    const ev=getEvent(choice.eventId,st);
    const opt=ev&&selectedOption(ev,choice.optionId,st);
    if(!opt) return null;
    st.pending=null;
    st.active={id:ev.id,choice:opt.id,at:ev.date,
      needsResult:!['observe','skip'].includes(opt.id) && !opt.confirmedBySystem};
    return {id:ev.id,year:ev.year,date:ev.date,background:ev.background,location:ev.title,
      actors:incidentCast(ev,opt.id).slice(),openingCast:opt.openingCast,kind:KIND[ev.kind],title:ev.title,
      instruction:'[호그와트 확정 장면: '+ev.title+']\n'
        +'사건 시점: '+ev.date+'. 플레이어가 선택한 행동: '+opt.label+'.\n'
        +'진입 상황: '+introFor(ev,st)+'\n'
        +(ev.kind==='chapter'?'이 장은 198개 원작 장 가운데 한 개다. 433개 세부 사건 장부와 연결되지만 아직 일어나지 않은 결과나 비밀은 먼저 밝히지 마라.\n':'')
        +(ev.sceneGuide?'현장 진행 단서: '+ev.sceneGuide+'\n':'')
        +'장면의 실제 목표: '+opt.intent+'\n'
        +'플레이어가 없는 곳에서 진행되는 일: '+opt.offscreen+'\n'
        +'이번 응답은 이 장면의 첫 대사/행동을 실제로 보여 줘야 한다. '
        +'한 번에 모든 결말까지 요약하지 말고 플레이어가 추가로 말하고 행동할 기회를 남겨라. '
        +'대화·이동·수면 등 실제로 실행된 행동에 맞는 시간만 흘려라. '
        +'이미 플레이어가 해결한 일과 앞으로 벌어질 일을 혼동하지 마라.'};
  }
  // Public historical incidents unfold even without the player clicking
  // 'participate'. Players may interrupt them through a genuine decision.
  function startAmbient(st){
    ensure(st);
    if(!st.pending||st.active)return null;
    const ev=getEvent(st.pending.id,st);
    if(!ev)return null;
    return start(st,{eventId:ev.id,optionId:'observe'});
  }
  function shouldStartAmbient(st){
    ensure(st);
    const ev=st.pending&&getEvent(st.pending.id,st);
    return !!ev;
  }
  function activeChoices(st){
    ensure(st);
    if(!st.active||st.active.choice!=='observe')return [];
    const ev=getEvent(st.active.id,st);
    return ev?optionsFor(ev,st).filter(v=>!v.includes('] skip')):[];
  }
  function interrupt(st,input){
    ensure(st);
    if(!st.active||st.active.choice!=='observe')return null;
    const choice=typeof input==='string'?parseChoice(input):input;
    if(!choice||choice.eventId!==st.active.id||choice.optionId==='skip'||choice.optionId==='observe')return null;
    const ev=getEvent(st.active.id,st),opt=selectedOption(ev,choice.optionId,st);
    if(!opt)return null;
    st.active.choice=opt.id;
    st.active.needsResult=!opt.confirmedBySystem;
    return {id:ev.id,choice:opt.id,title:ev.title,actors:incidentCast(ev,opt.id).slice(),openingCast:opt.openingCast,
      instruction:'[호그와트 사건 진행 중 플레이어의 실제 개입] '+ev.title+'\n'
        +'사용자가 직접 선택한 행동: '+opt.label+'\n'
        +'의도: '+opt.intent+'\n'
        +(opt.confirmedBySystem
          ? '사전에 준비한 독립 증거가 충족되어 이 특정 행동의 핵심 결과는 게임 시스템에서 확정한다. 그 성공의 구체적 장면과 NPC의 자율적인 반응을 보여라. 다른 결과까지 자동 성공시키지 마라. '
          : '행동의 성공을 자동 확정하지 말고 실제 장면의 결과와 NPC 반응을 이어서 보여라. ')
        +'사건의 날짜와 장소, 다른 사람의 독립 행동은 보존하라.'};
  }
  // Ordinary free-text roleplay must not vanish when a scripted event ends.
  // This records attempted player actions (not an invented success/failure result).
  function noteAction(st,raw) {
    ensure(st);
    if(!st.active)return false;
    const text=String(raw||'').trim().replace(/\s+/g,' ').slice(0,220);
    if(!text || /^▶/.test(text))return false;
    st.active.needsResult=true;
    const notes=st.active.actions||(st.active.actions=[]);
    if(notes.at(-1)===text)return false;
    notes.push(text);
    if(notes.length>14)notes.shift();
    return true;
  }
  // Keep the exact on-screen text in the save. Never match paraphrases or user input.
  function normalizeOutcome(st,result,scene,actors) {
    if(!result || typeof result!=='object' || Array.isArray(result))return;
    if(typeof result.evidence==='string' && typeof scene==='string'){
      const text=result.evidence.trim();
      const quotes={'“':'”','‘':'’','"':'"',"'":"'"};
      const bare=quotes[text[0]]===text.at(-1) ? text.slice(1,-1).trim() : text;
      for(const fragment of new Set([text,bare])){
        if(!fragment)continue;
        if(fragment.length>=8 && scene.includes(fragment)){result.evidence=fragment;break;}
        // A complete short utterance can be cited with its original speaker.
        const matching=[...new Set(scene.split('\n').filter(line=>{
          const colon=line.indexOf(': ');
          return colon>0 && line.length>=8 && line.slice(colon+2).trim()===fragment;
        }))];
        if(matching.length===1){result.evidence=matching[0];break;}
      }
    }
    for(const key of ['event_id','choice']){
      if(typeof result[key]==='string')result[key]=result[key].trim()==='null'?null:result[key].trim();
    }
    if(result.complete==='true'||result.complete==='false')result.complete=result.complete==='true';
    // The recorder sees full button captions. Only accept the current event's exact option.
    if(st.active && result.event_id===st.active.id && typeof result.choice==='string'){
      const ev=getEvent(st.active.id,st);
      if(ev && optionsFor(ev,st).includes(result.choice)){
        const parsed=parseChoice(result.choice);
        if(parsed?.eventId===ev.id && parsed.optionId!=='skip')result.choice=parsed.optionId;
      }
    }
    if(result.ties!=null){
      const {valid,skipped}=readTies(result.ties,actors);
      result.ties=valid;
      return skipped;
    }
    return 0;
  }
  // Trust is an optional per-actor delta, not evidence for the event itself.
  // Never guess, clamp, or round an invalid delta into a relationship change.
  function readTies(raw,actors) {
    const valid={};
    let skipped=0;
    if(raw==null || (Array.isArray(raw)&&raw.length===0))return {valid,skipped};
    if(typeof raw!=='object'||Array.isArray(raw))return {valid,skipped:1};
    for(const [id,value] of Object.entries(raw)){
      if(!actors.includes(id) || Object.hasOwn(Object.prototype,id))continue;
      let delta=value;
      if(typeof value==='string'){
        const match=/^([+\-−]?[0-5])(?:\.0+)?(?:\s*점)?$/.exec(value.trim());
        if(match)delta=Number(match[1].replace('−','-'));
      }
      if(!Number.isInteger(delta)||Math.abs(delta)>5){skipped++;continue;}
      valid[id]=delta;
    }
    return {valid,skipped};
  }
  // Only the displayed scene can confirm an outcome; player intent is not proof.
  function recordOutcome(st,result,scene,{date,turn,actors=[],onIssue}={}) {
    ensure(st);
    const fail=code=>{onIssue?.(code);return false;};
    if(!result || typeof result!=='object' || Array.isArray(result) || !Number.isInteger(turn) ||
       (result.canon!=null&&!Array.isArray(result.canon)) ||
       !/^\d{4}-\d{2}-\d{2}$/.test(String(date||'')))return fail('format');
    const active=st.active,expected=active?.id||null;
    if((result.event_id??null)!==expected)return fail('event_id');
    if(typeof result.summary!=='string' || !result.summary.trim())return fail('summary');
    if(typeof result.evidence!=='string' || result.evidence.trim().length<8 ||
       typeof scene!=='string' || !scene.includes(result.evidence))return fail('evidence');
    if(typeof result.complete!=='boolean')return fail('complete');
    if(st.lastResultTurn===turn)return true;
    const ev=active&&getEvent(active.id,st);
    const choice=result.choice==null?null:String(result.choice);
    const opt=choice && choice!=='freeform' && ev && selectedOption(ev,choice,st);
    if(choice && choice!=='freeform' && !opt)return fail('choice');
    const {valid:ties}=readTies(result.ties,actors);
    const prior=active?.outcome;
    const canon=new Map((prior?.canon||[]).map(x=>[x.id,x]));
    for(const change of result.canon||[])canon.set(change.id,change);
    const outcome={choice:choice||prior?.choice||'freeform',flags:choice?{...(opt?.flags||{})}:{...(prior?.flags||{})},
      summary:result.summary.trim().slice(0,600),
      evidence:result.evidence.slice(0,600),canon:[...canon.values()],complete:result.complete};
    for(const [id,delta] of Object.entries(ties))
      st.ties[id]=Math.max(-10,Math.min(10,(st.ties[id]||0)+delta));
    st.lastResultTurn=turn;
    if(active){active.outcome=outcome;active.needsResult=false;}
    else{
      applyOutcomeFlags(st,outcome);
      const record={id:'rp_'+turn,date,choice:'freeform',actions:[],outcome};
      st.decisions.push(record);
      st.publicConsequences.push({id:record.id,date,title:'자유 행동',choice:outcome.summary,
        actions:[],offscreen:'',visible:outcome.summary});
      st.publicConsequences=st.publicConsequences.slice(-32);
    }
    return true;
  }
  function applyOutcomeFlags(st,outcome){
    const facts=Object.assign({},...(outcome.canon||[]).map(x=>x.effects||{}));
    for(const [fact,key,value] of [
      ['pettigrew_captured','pettigrew','captured'],
      ['cabinet_entry_blocked','tower','sealed_cabinet'],
      ['draco_disarm_prevented','tower','guarded_wand'],
      ['stone_under_staff_guard','stone_finale','preempt']
    ]){
      if(facts[fact]===true)st.agency[key]=value;
      else if(facts[fact]===false && st.agency[key]===value)delete st.agency[key];
    }
  }
  function finish(st) {
    ensure(st);
    if(!st.active || st.active.needsResult) return null;
    const ev=getEvent(st.active.id,st);
    const outcome=st.active.outcome;
    const requested=selectedOption(ev,st.active.choice,st);
    const actual=outcome?.choice || (requested?.confirmedBySystem||requested?.id==='skip'
      ? requested.id : 'observe');
    const opt=selectedOption(ev,actual,st);
    // Ordinary option effects require a confirmed scene, never a menu click alone.
    const effects=!outcome && requested?.confirmedBySystem ? requested.delta||{} : {};
    for(const [id,delta] of Object.entries(effects)) {
      const prev=st.ties[id]||0;st.ties[id]=Math.max(-10,Math.min(10,prev+delta));
    }
    Object.assign(st.agency,outcome?.flags||opt?.flags||{});
    if(outcome)applyOutcomeFlags(st,outcome);
    const actions=(st.active.actions||[]).slice();
    const actualChoice=actual==='observe' && actions.length ? 'freeform' : actual;
    const consequence={id:ev.id,date:ev.date,title:ev.title,choice:outcome?.summary||opt?.label||'자유 행동',
      actions,offscreen:outcome ? '' : opt?.offscreen||'',visible:outcome?.summary||(ev.schoolBoundary?'학사 일정을 마쳤다.':'현장을 떠났다.')};
    const record={choice:actualChoice,date:ev.date,actions,...(outcome?{outcome}:{} )};
    st.finished[ev.id]=record;
    if(ev.id.startsWith('meeting_'))st.appointments=st.appointments.filter(p=>p.id!==ev.id);
    st.decisions.push({id:ev.id,...record});
    st.publicConsequences.push(consequence);
    st.publicConsequences=st.publicConsequences.slice(-32);
    st.active=null;
    st.lastTransition=ev.id;
    return consequence;
  }
  function resume(st) {
    ensure(st);
    if (st.pending) { const e=getEvent(st.pending.id,st);return e?{
      mode:'offer',id:e.id,title:e.title,intro:introFor(e,st),
      choices:optionsFor(e,st),background:e.background}:null; }
    if (st.active) { const e=getEvent(st.active.id,st); return e?{mode:'active',title:e.title,choice:st.active.choice}:null; }
    return {mode:'idle'};
  }
  function encounterRecall(log,cast,cards,rooms,room){
    if(!Array.isArray(log))return '';
    const important=/약속|비밀|거절|사과|입맞춤|입술을\s*맞|입을\s*맞|키스|선을\s*그/;
    const groups=[];
    let group=null,action='';
    for(const line of log){
      if(line?.isPlayer||line?.isPlayerLine){group=null;action=String(line.text||'');continue;}
      if(line?.pending||!line?.bgFile||typeof line.text!=='string'||!line.text.trim())continue;
      if(!group||group.bg!==line.bgFile){
        group={bg:line.bgFile,action,lines:[]};groups.push(group);
      }
      group.lines.push(line);
    }
    const memory=globalThis.PandoraHogwartsMemory||(typeof module!=='undefined'&&module.exports?require('./memory.js'):null);
    const resolved=memory?.resolvedPlans(groups.map(({bg,action,lines})=>({room:bg,input:action,lines})).reverse());
    const rows=[],shownResolutions=new Set();
    const resolutionText=resolution=>resolution.text.slice(0,150)+' [이행된 당시 계획: '+resolution.plan.slice(0,120)+']';
    for(const id of (cast||[]).slice(0,6)){
      if(!Object.hasOwn(cards,id))continue;
      const candidates=[];
      for(let i=groups.length-1;i>=0;i--){
        const {bg,lines}=groups[i],own=lines.filter(line=>line.char_id===id);
        if(!own.length)continue;
        const solo=lines.every(line=>!line.char_id||line.char_id===id);
        const moment=lines.find(line=>(important.test(line.text)||resolved?.has(line))&&(line.char_id===id||
          (solo&&!line.char_id&&line.speaker==='나레이터')));
        const quote=moment||own.at(-1);
        candidates.push({bg,quote,moment:!!moment});
      }
      const remembered=candidates.find(item=>item.moment&&item.bg===room)||
        candidates.find(item=>item.moment)||candidates[0];
      if(!remembered)continue;
      const recent=candidates.find(item=>item!==remembered&&item.bg===room)||candidates.find(item=>item!==remembered);
      const excerpts=[remembered,recent].filter(Boolean).map(({bg,quote})=>{
        const resolution=resolved?.get(quote);
        if(resolution){
          shownResolutions.add(resolution);
          return '['+(rooms[resolution.record.room]?.label||resolution.record.room)+'] 이행 확인: '+resolutionText(resolution);
        }
        const text=quote.text.replace(/\s+/g,' ').trim();
        const offset=Math.max(0,text.search(important)-60);
        return '['+(rooms[bg]?.label||bg)+'] '+(offset?'…':'')+text.slice(offset,offset+180)+
          (text.length>offset+180?'…':'');
      });
      rows.push('- '+cards[id].name+'('+id+'): '+[...new Set(excerpts)].join(' / '));
    }
    const encounters=rows.length?'\n## 현재 인물과 나눈 이전 장면의 기록\n'+rows.join('\n')+'\n'
      +'각 기록은 해당 인물과 플레이어가 이미 대화한 장면이다. 첫 만남처럼 되돌리지 않는다. '
      +'그 장면에 직접 참여한 인물만 자기 경험을 기억하며, 발언·예정·거절을 성립한 합의로 바꾸지 않는다. '
      +'이행을 확인한 용건은 이미 끝난 일로 이어간다. 과거 대사의 “내일”은 그 대사를 한 시점 기준이다. '
      +'이전 친밀한 행동이나 사적인 약속이 지금의 의사나 감정을 대신하지 않는다. '
      +'경계하거나 화를 낼 때도 그 순간의 원인과 그동안의 관계가 이어지도록 한다.\n':'';
    const completed=[...new Set(resolved?.values())].slice(-3).filter(item=>!shownResolutions.has(item));
    const outcomes=completed.length?'\n## 최근 약속의 이행 확인 (GM 참고)\n'
      +completed.map(item=>'- '+(cards[item.actor]?.name||item.actor)+'의 확인: '+resolutionText(item)).join('\n')+'\n'
      +'완료된 용건을 예정으로 되돌리지 않는다. 이후에 실제로 합의한 다른 약속은 별개다. 인물의 지식은 직접 알게 된 범위에서만 이어간다.\n':'';
    // shortcut: legacy logs have no witness field; surface bounded evidence from action and narration until saves track witnessed facts.
    const privateAction=/(?:몰래|혼자서?|은닉|감춘다|숨긴다|숨겨\s*둔다|밀봉|(?:정제|제조|조제|제작)(?:를|을)?\s*(?:한다|시작|완료|마친다))/;
    const result=/(?:은닉|숨겼|감췄|감추었|밀봉|완성|응결|목격|전해)/;
    const unseen=[];
    const listed=new Set();
    for(let i=groups.length-1;i>=0&&unseen.length<4;i--){
      const {bg,action,lines}=groups[i];
      if(!privateAction.test(action)||listed.has(action)
        ||!lines.every(line=>!line.char_id&&line.speaker==='나레이터'))continue;
      listed.add(action);
      const excerpt=lines.findLast(line=>result.test(line.text))?.text;
      unseen.unshift('- ['+(rooms[bg]?.label||bg)+'] 플레이어 행동: '+action.replace(/\s+/g,' ').slice(0,140)
        +(excerpt?' / 당시 서술: '+excerpt.replace(/\s+/g,' ').slice(0,175):''));
    }
    if(!unseen.length)return encounters+outcomes;
    return encounters+outcomes+'\n## 목격·전달이 확인되지 않은 플레이어 행동 (GM 참고)\n'+unseen.join('\n')+'\n'
      +'그 장소에 전에 있었거나 같은 물건을 건넸어도, 이후 제조·보관·이동 등은 각각 별도의 사실이다. '
      +'이후 실제로 목격했거나 전달받았거나 단서로 알아낸 장면이 있을 때만 그 인물이 아는 범위에 포함한다. '
      +'이전 대사의 질문·추측·근거 없는 단정과 자동 지식 메모만으로는 알아낸 근거가 되지 않는다.\n';
  }
  function context(st) {
    ensure(st);
    const recent=st.publicConsequences.slice(-10);
    const ties=Object.entries(st.ties).map(([id,n])=>id+': '+(n>0?'신뢰+':'경계')+n).join(', ');
    const last=recent.map(r=>'- '+r.title+' / 플레이어: '+r.choice+
      ((r.actions||[]).length?' / 직접 시도한 행동: '+r.actions.slice(-3).join('; '):'')+
      ' / 현장 밖: '+r.offscreen).join('\n');
    const active=st.active&&getEvent(st.active.id,st);
    return '\n\n## 호그와트 개인 세계선(실제 확정된 플레이 기록; 대사에 메타 상태 표기 금지)\n'
      +'- 유저 행동으로 쌓인 인상: '+(ties||'신뢰·경계 수치 변화 기록 없음')+'\n'
      +'- 관계/분기 확정: '+JSON.stringify(st.agency)+'\n'
      +'- 연대기·요약·나레이터 서술은 GM용 전체 상황이다. NPC의 대사·행동과 지식 갱신은 그 인물의 실제 목격·전달·발견 범위를 따른다. '
      +'함께 있던 장면에서 나온 약속은 기억하되, 헤어진 뒤 상대가 혼자 한 일의 결과나 장소를 미리 단정하지 않는다.\n'
      +(st.appointments?.length?'합의한 약속(당사자만 알고 있음): '+st.appointments.map(p=>p.id+' '+p.date+' '+(p.anyTime?'시간 미정':['아침','오후','저녁','밤'][p.slot])+' '+appointmentPlace(p)+' '+p.name+' “'+p.quote+'”').join(' / ')+'\n':'')
      +'- 최근 사건과 독립적인 NPC 행동:\n'+(last||'- 아직 없음')+'\n'
      +(active?'- 진행 중인 장면: '+active.title+' / 플레이어의 현재 대화와 행동에서 이어간다.\n':'')
      +(st.active?.outcome?'- 이 장면에서 이미 확인된 실제 결과: '+st.active.outcome.summary+'\n':'')
      +(st.active && st.active.actions?.length?'- 플레이어가 현재 장면에서 직접 시도한 행동(성공 확정 아님): '+st.active.actions.slice(-5).join(' / ')+'\n':'')
      +'- NPC는 플레이어가 함께하지 않은 모임·연구·행동도 스스로 진행했다. '
      +'나중에 소문으로 알 수 있지만 주인공이 직접 본 것처럼 회상시키지 마라.\n';
  }
  function outcomeContract(st){
    ensure(st);
    const ev=st.active&&getEvent(st.active.id,st);
    return '\n## 호그와트 실제 결과 기록 계약\n'
      +'state_update.hogwarts를 {event_id,summary,evidence,complete,choice,ties,canon,time} 객체로 기록한다. '
      +'event_id는 '+JSON.stringify(ev?.id||null)+'이다. summary는 이번 장면에서 실제 확인된 결과, '
      +'evidence는 이번 장면 본문에서 그대로 복사한 8자 이상의 근거다. '
      +'플레이어 입력·의도·가정·계획·NPC의 주장만으로 성공을 확정하지 않는다. 변화가 없다면 실제 나눈 대화만 기록한다. '
      +'complete는 이 장면이 실제 끝났을 때만 true이며 대화 중이면 false다. '
      +'choice는 실제 성립한 아래 행동 ID 또는 freeform이며, 아직 결과가 정해지지 않았다면 null이다. '
      +'처음 누른 선택지는 의도일 뿐이다. 취소·실패·다른 행동으로 바뀌면 그 실제 결과를 기록한다. '
      +'ties는 실제 교류한 인물 ID별 신뢰 변화량(-5~5 정수)이다. 변화가 없으면 {}이다. '
      +'처음 선택지의 호감 보상을 자동 복제하지 않는다. '
      +'canon은 원작 인과가 실제 바뀐 경우만 [{id,outcome:"altered 또는 prevented",summary,evidence,effects:{세계 상태 키:새 값}}]이다. '
      +'사건이 불발되면 prevented, 다른 결과로 일어나면 altered이며 미래의 예고·계획·실패한 시도에는 []이다. '
      +'원작과 다른 결과를 산문에만 쓰고 canon을 빠뜨리지 않는다. 성공한 자연어 개입은 버튼과 같은 세계 결과를 남겨야 한다. '
      +'한 사건을 바꿨다고 무관한 사건까지 미리 확정하지 않는다. '
      +'호그와트 시간은 N일차가 아닌 실제 연월일이다. 실제 시간이 흘렀다면 time:{value:"YYYY-MM-DD 아침|오후|저녁|밤",days:실제_지난_날수,evidence:"이번 본문에서 복사한 시간 경과 근거"}를 추가한다. '
      +'days는 기존 날짜와 새 날짜의 차이며 당일은 0, 하룻밤은 1이다. 내일의 계획·회상·대사 속 날짜는 현재 시간 변경이 아니다. '
      +'2일 이상 건너뛸 때는 플레이어가 직접 요청한 기간 경과 문구를 request에 그대로 복사한다. 플레이어가 요청하지 않은 여러 날·학년 도약은 하지 않는다. 시간이 흐르지 않았으면 time을 생략한다. '
      +(ev?'\n[현재 장면의 참조 행동 — 이 목록 밖의 실제 행동도 freeform으로 기록]\n'
        +optionsFor(ev,st).filter(x=>!x.includes('] skip')).join('\n'):'')+'\n';
  }
  function ending(st,canonState) {
    ensure(st);
    if(!st.finished.battle_of_hogwarts) return null;
    const route=st.agency.finale, known=canonState?.statuses?.b07c36s04;
    const changedHistory=st.agency.pettigrew==='captured'||
      st.agency.tower==='sealed_cabinet'||st.agency.tower==='guarded_wand';
    const unsettled=changedHistory||(known&&known!=='canonical');
    const title=unsettled?'바뀐 세계의 다음 장':route==='defend'?'호그와트의 수호자'
      :route==='save'?'한 사람을 지킨 마법사'
      :route==='evacuate'?'살아남은 이들의 증언':'호그와트 이후의 삶';
    const closest=Object.entries(st.ties).sort((a,b)=>b[1]-a[1])[0];
    let note=unsettled
      ? '1998년 5월. 지난 7년 동안 당신이 바꾼 선택으로 전쟁의 흐름이 원래 이야기와 갈라졌다. 마지막 대결의 일부 전제가 성립하지 않아 승리와 죽음은 아직 확정되지 않았다. 그 결과를 거짓으로 마무리하는 대신, 살아남은 이들은 새로운 현실에서 각자의 삶과 전투를 이어간다.'
      : changedHistory && !canonState
      ? '1998년 5월. 당신의 개입으로 원래 역사가 달라졌지만 최종 인과 기록을 확인할 수 없다. 누구의 죽음이나 완전한 승리도 자동으로 확정하지 않은 채 당신의 여정을 기록한다.'
      : '1998년 5월. 호그와트를 뒤흔든 전쟁이 끝났다. 당신은 예언의 주인공이 아니었지만, 당신이 떠난 자리에 선택의 흔적이 남았다.';
    if(closest && closest[1]>0)note+='\n\n오래 쌓아 온 신뢰 중 가장 크게 남은 인연은 '+({malfoy:'말포이',hermione:'헤르미온느',neville:'네빌',harry:'해리'}[closest[0]]||'한 친구')+'와의 관계였다.';
    note+='\n\n그동안의 사건을 기억하는 이들은 각자의 삶으로 돌아간다. 호그와트의 7년은 이대로 당신만의 기록이 된다.';
    return {title,narration:note,canonStatus:known||'unverified'};
  }
  function recoverMissedFinale(hp){
    const st=hp?.world;
    if(!valid(st)||st.finished.battle_of_hogwarts||st.active?.id==='battle_of_hogwarts'||st.pending?.id==='battle_of_hogwarts')return;
    const battle=getEvent('battle_of_hogwarts',st);
    if(hp.date<=battle.date)return;
    // Older saves could sleep through the battle. Keep the date and attribute no participation.
    const record={date:battle.date,choice:'skip',actions:[]};
    st.finished[battle.id]=record;
    if(!st.decisions.some(item=>item.id===battle.id))st.decisions.push({id:battle.id,...record});
  }
  function titleFor(id){ const e=getEvent(id,{decisions:[]});return e&&e.title; }
  return Object.freeze({createState,valid,calendarEvents,calendarDestination,nextEvent,getEvent,incidentCast,socialKey,socialRoom,activities,nearby,classmates,lessonRoster,directAddress,travelDestination,commitSocialTurn,restoreLatestAppointments,installChapterCatalog,offer,parseChoice,openingCastForInput,start,startAmbient,shouldStartAmbient,activeChoices,interrupt,noteAction,normalizeOutcome,recordOutcome,outcomeContract,finish,resume,context,encounterRecall,ending,recoverMissedFinale,
    isNext,isFinish,fastChoice,titleFor,EVENTS:EVENTS.map(x=>({...x,options:x.options.map(y=>({...y}))}))});
});
