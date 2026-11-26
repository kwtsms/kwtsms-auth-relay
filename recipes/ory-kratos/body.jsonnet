// kwtSMS for Ory Kratos: the body of the HTTP SMS courier channel (see kratos.courier.yml).
// Kratos renders the SMS text, then posts this JSON to https://www.kwtsms.com/API/send/ .
// Test mode is on: messages are queued, not delivered. Set test to '0' and use your own Sender ID to deliver.
// Use a dedicated kwtSMS API user for this, not your main login: the password sits in your Kratos config.
function(ctx) {
  username: 'your_api_username',
  password: 'your_api_password',
  sender: 'KWT-SMS',  // KWT-SMS is for tests only
  mobile: std.lstripChars(ctx.recipient, '+'),  // Kratos sends E.164 (+965...); kwtSMS wants digits only
  message: ctx.body,
  test: '1',
}
