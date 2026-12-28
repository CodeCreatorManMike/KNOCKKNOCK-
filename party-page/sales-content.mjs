export const categories=['The event','Social','Hesitation','Tickets'];
export const questions=[
  ['Someone says they’ll buy their ticket closer to the event. What should you say?',
    ['Tickets are definitely selling out tonight.','Fair enough! Keep an eye on the ticket tiers.','You have to buy right now.'],
    1,'Genuine urgency works better than false pressure.'],
  ['Which ticket link should you send someone who wants to attend?',
    ['The generic event ticket link.','Another promoter’s link.','Your own unique FIXR rep link.'],
    2,'Your personal FIXR link ensures eligible ticket sales are attributed to you.'],
  ['Someone says they don’t know anyone going. What’s the best response?',
    ['Make them feel welcome and invite them along.','Ignore them.','Promise everyone they know is going.'],
    0,'People want to feel included. Make the invitation personal and genuine.']
];
export const facts=['Date','Venue','Music','Dress code','Age restrictions','Accepted identification','Ticket prices','Ticket availability','Entry times','Last entry','Refund policies','Accessibility','Other event rules','Concept','Organiser'];
const cards=[
 ['What’s {{event_name}}?','It’s a one-night rave at {{venue_name}} on {{event_date}}. {{music_genres}}, run by Oxford students.','Sell the experience, not just the ticket.',0],
 ['I don’t know anyone going.','Come with us! We’re getting a group together for it.','Make them feel welcome. Only suggest joining a group if one genuinely exists.',1],
 ['I’ll buy closer to the time.','Yeah, fair enough! Just keep an eye on the ticket tiers because prices can change.','Create genuine urgency without pressuring anyone.',2],
 ['What do I wear?','{{dress_code}}! Think festival fits, sunglasses and anything fun.','Help them picture themselves at the event.',0],
 ['Where is it?','{{venue_name}}.','Keep factual answers short and accurate.',0],
 ['When is it?','{{event_date}}. Get the date in your calendar!','Make it easy for them to start planning.',0],
 ['Where do I buy tickets?','I’ve got you! Here’s my ticket link: {{fixr_link}}','Always use your own unique FIXR rep link.',3],
 ['How much are tickets?','Here’s the ticket page with the current prices and available releases: {{fixr_link}}','Ticket prices can change. Never guess.',3],
 ['What if none of my friends want to go?','Send it into your group chat and see who’s up for it. I’m happy to send you the event details.','Help people organise their night out without pressuring them.',1],
 ['Is it actually going to be good?','We’re putting together a Friday rave with {{music_genres}}. It’s something a bit different for Oxford.','Be enthusiastic, but never make up claims.',2]
].map(([question,response,tip,category])=>({question,response,tip,category:categories[category],published:true,keywords:''}));
export const defaults={cards,pitch:'Come to {{event_name}} with me! {{event_date}} at {{venue_name}}. {{music_genres}}.',faq:{},date:''};
export const nightShift={
 date:'2027-02-12',
 pitch:'It’s a one-night rave at The Baron, bringing something fresh to Fridays in Oxford. House, techno, UK rave classics and a proper festival vibe.',
 faq:{Venue:'The Baron, Oxford',Music:'House, techno and UK rave classics','Dress code':'Rave wear','Age restrictions':'18+',Concept:'One-night festival-style rave experience',Organiser:'KNOCK KNOCK'}
};
export function eventContent(event,config){
 const global=config['']||defaults;
 const specific=config[event.id]||(event.id==='NIGHT_SHIFT'?nightShift:{});
 const content={...global,...specific,faq:{...global.faq,...specific.faq}};
 const date=content.date && new Date(content.date+'T12:00:00Z');
 const eventDate=date?date.toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London'}):'';
 const values={event_name:event.name,event_date:eventDate,venue_name:content.faq.Venue,music_genres:content.faq.Music,
   dress_code:content.faq['Dress code'],fixr_link:event.link,promoter_name:event.displayName,
   days_until_event:date?String(Math.round((date-new Date(new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/London'})+'T12:00:00Z'))/86400000)):''};
 const render=text=>{
   let missing=false;
   const output=text.replace(/\{\{([^{}]+)\}\}/g,(_,key)=>{if(!values[key])missing=true;return values[key]||'';});
   return missing||/[{}]/.test(output)?'':output;
 };
 return {render,pitch:render(content.pitch),faq:facts.map(label=>[label,label==='Date'?eventDate:content.faq[label]||'']),
   cards:content.cards.filter(c=>c.published).map(c=>({...c,question:render(c.question),response:render(c.response),tip:render(c.tip)}))};
}
