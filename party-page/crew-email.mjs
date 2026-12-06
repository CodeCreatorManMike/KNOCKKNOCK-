const assets = 'https://knockknockox.com/crew/mail/';
const escape = value => value.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function promoterInvitation(email, link) {
  const intro = 'We’ve picked you to join the Knock Knock promoter crew. Welcome aboard. When our next Oxford night goes on sale, you’ll have a personal ticket link to send to the people you want on the dance floor.';
  const activate = 'Use '+email+' to choose your password. This invitation is yours to use once and expires in seven days.';
  const rewards = 'Earn £1 for each paid ticket sold through your link. Your sales carry across nights, with extra cash at 10, 25, 50 and 100 tickets. At 100, that’s £140 in total.';
  const dashboard = 'Your dashboard holds your event links, shows how close you are to your next badge, and lets you request a bank transfer once your sales settle.';
  const signoff = 'See you on the dance floor,';
  const title = 'You’re on the crew.';
  const text = [title,intro,'Activate your dashboard: '+link,activate,dashboard,rewards,'Coming soon: story artwork, ready-to-post clips and messages for your group chats.',signoff+'\nThe Knock Knock team'].join('\n\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Your Knock Knock crew pass</title></head>
<body style="margin:0;background:#f2ecdc;color:#241e1c;font:16px/1.5 Arial,sans-serif"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;border:2px solid #241e1c;background:#fffbee;text-align:left">
<tr><td style="background:#241e1c;color:#fffbee;padding:12px 22px;font-weight:bold;letter-spacing:2px">KNOCK KNOCK</td></tr>
<tr><td style="background:#b5dbea;padding:22px;border-bottom:2px dashed #241e1c"><table role="presentation" width="100%"><tr><td><img src="${assets}admit-one.png" width="115" alt=""><h1 style="font: bold 42px/1 Georgia,serif;margin:14px 0 0">${title}</h1></td><td align="right" width="95"><img src="${assets}cupman.png" width="95" alt="Cupman"></td></tr></table></td></tr>
<tr><td style="padding:0 22px 20px"><p>${intro}</p><p style="margin:25px 0"><a href="${escape(link)}" style="display:inline-block;background:#b4172d;color:white;padding:13px 19px;border-radius:5px;font-weight:bold;text-decoration:none">Activate my dashboard</a></p><p style="font-size:14px">${escape(activate)}</p><hr style="border:0;border-top:1px dashed #80796d;margin:24px 0"><img src="${assets}crew-pass.png" width="115" alt=""><h2 style="font:bold 26px Georgia,serif;margin:12px 0">Inside your dashboard</h2><p>${dashboard}</p><p>${rewards}</p><p><strong>Coming soon</strong> · Story artwork, ready-to-post clips and messages for your group chats.</p><p>${signoff}<br><strong>The Knock Knock team</strong></p></td></tr></table></td></tr></table></body></html>`;
  return {text,html};
}
