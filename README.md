# The 2026 Gilmor Cookie Party

A little voting app for a holiday cookie party. Guests scan a QR code and vote, anonymously, for
**Most Creative**, **Most Festive**, **Best Tasting** and **Best All Around**.

- `/` is the voting page. Guests type the cookie names themselves. One ballot per phone; voting again updates it.
- `/host` is for the host: open and close voting, watch live results, merge duplicate cookie names, and reveal the winners on everyone's phone.
- `/poster` is a printable letter-size poster with the QR code.

## Run it

No dependencies, just Node 18 or newer:

```
node server.js
```

Then open http://localhost:3001/host. Set the host password with the `HOST_KEY` environment variable
(without it, the password is `cookies`, which is only meant for trying it locally).
Votes are saved to `votes.json`, or in `DATA_DIR` if that is set.

## Deploy

`render.yaml` sets it up as a Render web service with a small persistent disk for the votes.
Set `HOST_KEY` in the Render dashboard.
