# kwtSMS for authentik: paste this into Customization, Property Mappings, Create, Webhook Mapping.
# Then pick it as "Mapping" in an SMS Authenticator Setup stage with provider Generic and
# External API URL https://www.kwtsms.com/API/send/ . authentik posts the returned dict as JSON.
# Test mode is on: messages are queued, not delivered. Set "test" to "0" and use your own Sender ID to deliver.
# Use a dedicated kwtSMS API user for this, not your main login.

# "+965 5000 0000", "00965...", Arabic-Indic or Persian digits -> 96550000000
mobile = "".join(str(int(c)) for c in device.phone_number if c.isdecimal()).lstrip("0")

return {
    "username": "your_api_username",
    "password": "your_api_password",
    "sender": "KWT-SMS",  # KWT-SMS is for tests only
    "mobile": mobile,
    "message": f"Your verification code is {token}",
    # Arabic: "message": f"رمز التحقق: {token}",
    "test": "1",
}
