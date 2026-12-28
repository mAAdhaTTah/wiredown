---
excalidraw-font: Helvetica
excalidraw-css: ".wiredown-block svg{display:block}"
---

## Sign in

```wiredown
window: Sign in
  h2: Welcome back
  field: Email #email
  field: Password #password
  row:
    button: *Sign in #submit
    link: Forgot password? #forgot
```

^sign-in

## Request a reset link

```wiredown
window: Reset your password
  text: Enter the email you signed up with and we will send a link.
  field: Email #email
  row:
    button: *Send link #send
    button: Cancel #cancel
```

^reset-request

## Link sent

```wiredown
extends: reset-request
replace: send
  button: Send again #send
before: email
  alert: {check} We sent a link to dana@example.com. It expires in 30 minutes. #notice
```

^reset-sent
