## Orders

```wiredown
window: Orders
  row:
    h2: Orders
    buton: *New order #new
  grid #orders
  Order | Customer | Total | Status
  #1042 | Ines Okafor | $84.00 | Paid
  #1043 | Ravi Menon | $19.50 | Refunded ⋯
  alert: {inf} Orders older than 90 days are archived. #archive
```

^orders

## Orders after refund

```wiredown
extends: orders
replace: archive-note
  alert: {check} Order #1042 was refunded. #archive
rows: orders
  #1042 | = | = | Refunded
```

^orders-refunded

## Refund dialog

```wiredown
dialog: Refund order #1042
  text: Refund $84.00 to Ines Okafor?
  field: Reason #reason
   row:
    button: *Refund #confirm
    button: Cancel #cancel
```

^orders
