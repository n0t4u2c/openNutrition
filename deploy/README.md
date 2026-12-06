# Deploying StuFood to the Synology

`compose.yaml` here is the one the NAS runs. `update.sh` is pasted once into a DSM Task
Scheduler task (user-defined script, run as root), the same way StuFit's is. Pressing Run on
that task fetches this compose file from GitHub, pulls the images, restarts only what changed,
and on the very first run seeds the food catalogue.

Nothing secret is in the repo. `/volume1/docker/stufood/.env` on the NAS holds:

    TUNNEL_TOKEN=<token from Cloudflare, tunnel public hostname stufood.stuart.farm -> http://app:3000>
    POSTGRES_PASSWORD=<any long random string, chosen once and never changed>
    ANTHROPIC_API_KEY=<the Claude API key, the same one StuFit's coach uses. Model: claude-sonnet-5-5 in compose.yaml>

To release: push to `stufood` (the StuFood images workflow publishes `ghcr.io/n0t4u2c/stufood`),
then press Run on the NAS. The compose file pulls `latest`, so every Run picks up the newest
build of the branch.

The first account to register becomes admin. Once everyone is in, set `REGISTRATION_OPEN: "false"`
in compose.yaml and invite with codes from Settings, Account, Invites.

Linking to StuFit: in StuFood, Settings, Your data, link openGym, with https://stufit.stuart.farm
and a pairing code from StuFit's Settings, Account. In StuFit, Settings, Integrations, Sister
apps, openNutrition, with https://stufood.stuart.farm and a code from StuFood.
