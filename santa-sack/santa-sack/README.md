# Santa's prize sack

A Christmas prize draw. Anyone with the web address types their name and pulls a random prize, as many times as they like. Each prize comes out once, then the sack refills itself with every prize. The winners list keeps going.

## Put it on Railway

1. **GitHub:** make a new **private** repository and upload every file in this folder.
2. **Railway:** choose New Project, then GitHub repo, and pick that repository.
3. **Volume:** right-click the project canvas, create a volume, connect it to the service and set the mount path to `/data`. This is where winners are saved.
4. **Password:** in the service's Variables tab, add `ADMIN_PASSWORD` with at least 10 characters. Don't put it in GitHub. It is only for the organiser page.
5. **Web address:** in the service's Settings, under Networking, generate a domain.
6. Deploy the changes and share the address.

Run one copy of the service only (the default). More than one would not share the same sack.

## Organiser page

Go to `/admin` on your address and sign in to put a prize back, or clear the winners and put every prize back.

## Change the prizes

Edit `prizes.json`. Keep the `p30`-style ids as they are, because saved wins use them, and give any new prize an id of its own.
