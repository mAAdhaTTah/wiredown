# Review of the checkout flow

The flow in `flows/checkout.excalidraw.md` only shows a payment that goes
through. Card declines are not covered.

After Pay, add a decision on whether the payment was accepted. Yes goes to
the confirmation, as now. No goes to a new screen, `checkout-declined`: the
checkout screen with an error above the payment form saying the card was
declined and to try another card, and with the card number marked invalid.

Keep the rest of the drawing as it is; I moved things around by hand.
