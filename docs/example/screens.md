---
excalidraw-font: Helvetica
excalidraw-css: ".wiredown-block svg{display:block}"
---

# Sign-in screens

The example drawn in the [README](../../README.md).

## Sign in

```wiredown
window: Sign in
  heading: Welcome back
  alert: {info} New here? [Create an account] #notice
  form:
    field: Email | input: ada@example.com #email
    field: Password | password: #password
    checkbox: Remember me
  row:
    link: Forgot password?
    button: *Sign in #submit
```

^sign-in

## Wrong password

```wiredown
extends: sign-in
replace: notice
  alert: {warning} That password is not right. [Reset it]
replace: password
  field: Password | password: (invalid)
```

^sign-in-wrong-password

The email stays filled in so the person only retypes the password.
