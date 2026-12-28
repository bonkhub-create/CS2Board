const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync('private/board.html','utf8');
const f=name=>{const start=html.indexOf('function '+name+'('),end=html.indexOf('\n}',start);assert(start>=0&&end>=0,name);return html.slice(start,end+2)};
let source=`
let pendingTeammate=null, elements=[], selectedEl=null, currentPlayerColor='blue', currentTool='teammate', undo=0;
let currentRosterId='bonk';const rosterPlayer=(id)=>({id,name:'bonk',color:'blue'});
let isPanning=false,isRotatingPlayer=false,isResizingText=false,isDragging=false,isDrawing=false,isMeasureDrawing=false,measurePath=[],drawPath=[],middleDown=false,spaceDown=false;
const getPos=e=>({x:e.clientX,y:e.clientY});const toWorld=(x,y)=>({x,y});const toScreen=(x,y)=>({x,y});const hitTest=()=>null;const isPanMode=()=>false;
const updateSidebar=()=>{}, render=()=>{}, pushUndo=()=>{undo++};
`+[f('orientPendingTeammate'),f('cancelTeammatePlacement'),f('onDown'),f('onMove'),f('onUp')].join('\n')+`
const mouse=(x,y)=>({clientX:x,clientY:y,button:0});
onDown(mouse(50,50)); assert.equal(elements.length,0); assert.ok(pendingTeammate);
onMove(mouse(50,10)); assert.equal(elements.length,0); assert.equal(pendingTeammate.angle,-Math.PI/2);
onUp(mouse(50,10)); assert.equal(elements.length,1); assert.equal(elements[0].angle,-Math.PI/2);assert.equal(elements[0].rosterId,'bonk');assert.equal(elements[0].name,'bonk');assert.equal(elements[0].x,50);assert.equal(elements[0].y,50);assert.equal(undo,1);assert.equal(pendingTeammate,null);
onDown(mouse(100,100));onUp(mouse(100,100));assert.equal(elements.length,2);assert.equal(elements[1].angle,0);assert.equal(undo,2);
onDown(mouse(200,200));onMove(mouse(230,230));cancelTeammatePlacement();assert.equal(elements.length,2);assert.equal(undo,2);assert.equal(pendingTeammate,null);
console.log('PASS: press/drag preview, release commits position and angle, normal click, cancel, one undo snapshot per placement');
`;
vm.runInNewContext(source,{assert,console,Math});
