---
excalidraw-font: Helvetica
excalidraw-css: ".wiredown-block svg{display:block}"
---

## Cart

```wiredown
window: Your cart
  grid #items
  Item | Qty | Price
  Canvas tote | 1 | $24.00
  Enamel mug | 2 | $28.00
  row:
    text: Total $52.00 #total
    button: *Check out #checkout
```

^cart

## Checkout

```wiredown
window: Checkout
  form: Payment #payment
    field: Name on card | input: Dana Whitfield #name
    field: Card number | input: 4242 4242 4242 4242 #card
    field: Expiry | input: 08 / 29 #expiry
  row:
    text: Total $52.00 #total
    button: *Pay $52.00 #pay
```

^checkout

## Order confirmed

```wiredown
window: Order confirmed
  alert: {check} Thanks, Dana. Order #5121 is confirmed. #confirmed
  text: A receipt was sent to dana@example.com.
  button: Continue shopping #continue
```

^order-confirmed
