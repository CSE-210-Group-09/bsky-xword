# Deployment runbook

The app runs on one Azure VM in Pranav's Azure for Students subscription. The decisions are in ADRs 0014 to 0017.

- **Site:** https://bsky-xword.westus2.cloudapp.azure.com
- **Azure:** resource group `bsky-xword`, VM `xword` (`Standard_B2ats_v2`: 2 vCPU AMD burstable, 1 GiB RAM, covered by the student 750-hour allowance), region `westus2`
- **On the VM:** everything lives in `/srv/xword` (`compose.yaml`, `Caddyfile`, `release.sh`, `.env`, `data/`, `backups/`)

## Provision the VM (once)

In [Azure Cloud Shell](https://shell.azure.com), using **Bash**, signed in to the Azure for Students subscription. Cloud Shell doesn't need a storage account for this.

```bash
git clone https://github.com/CSE-210-Group-09/bsky-xword.git
cd bsky-xword
./deploy/provision.sh bsky-xword [region] [size]
```

- **Defaults:** `westus2` and `Standard_B1s`.
- **Capacity error** (`SkuNotAvailable`): try `Standard_B2ats_v2`, which the same 750 free hours cover, or another region.
- **Policy error** (`RequestDisallowedByAzure`): the region isn't allowed for the subscription. List the allowed regions with:
  ```bash
  az policy assignment list --query "[].parameters.listOfAllowedLocations.value[]" -o tsv
  ```
- **Rerunning is safe.** The script reuses the resource group if it already exists.

The script prints three values for GitHub. Copy the private key before closing Cloud Shell; the script keeps no copy.

## GitHub settings

In **Settings → Secrets and variables → Actions**:

| Name | Where | Value |
| --- | --- | --- |
| `DEPLOY_HOST` | Variables | the site host, e.g. `bsky-xword.westus2.cloudapp.azure.com` |
| `DEPLOY_SSH_KEY` | Secrets | the whole private key, **including** the `-----BEGIN OPENSSH PRIVATE KEY-----` and `-----END OPENSSH PRIVATE KEY-----` lines |
| `DEPLOY_KNOWN_HOSTS` | Secrets | the one line `<host> ssh-ed25519 AAAA…` |

The app's own settings aren't secrets and live in the repo:
- `PUBLIC_URL` comes from `deploy/compose.yaml`, built from `SITE_HOST` in `/srv/xword/.env`.
- `DB_PATH`, `PUZZLES_DIR`, `PORT` and `NODE_ENV` are set in the `Dockerfile`.

## How deploys happen

- **Every merge to `main`** runs CI. When CI passes, the Deploy workflow:
  - builds the image and smoke-tests it;
  - copies it to the VM over SSH and switches to it;
  - checks the live site.
- **Manual deploy:** Actions → Deploy → Run workflow.
- **Puzzles ship the same way.** A puzzle file must be merged, and therefore deployed, before its Pacific date.

## Check on it

```bash
curl https://bsky-xword.westus2.cloudapp.azure.com/api/health
ssh deploy@bsky-xword.westus2.cloudapp.azure.com 'cd /srv/xword && docker compose ps && docker stats --no-stream'
ssh deploy@bsky-xword.westus2.cloudapp.azure.com 'cd /srv/xword && docker compose logs --tail 100 app'
```

`deploy@` needs the deploy key. Otherwise use admin access, below.

## Roll back

Each deploy keeps the image it replaced as `bsky-xword:previous`:

```bash
ssh deploy@<host> 'cd /srv/xword && docker tag bsky-xword:previous bsky-xword:current && docker compose up -d'
```

Then revert the bad commit on `main`, so the next deploy doesn't bring it back.

## Restore the database from a backup

A cron job copies the database to `/srv/xword/backups/xword-YYYY-MM-DD.db` daily at 10:15 UTC and keeps 7 days. On the VM:

```bash
cd /srv/xword
ls backups
docker compose stop app
sudo cp backups/xword-YYYY-MM-DD.db data/xword.db
sudo rm -f data/xword.db-wal data/xword.db-shm
sudo chown 1000:1000 data/xword.db
docker compose start app
```

## Admin access

- **From Cloud Shell, with Microsoft Entra sign-in:**
  ```bash
  az ssh vm -g bsky-xword -n xword
  ```
  If that isn't enabled, use the admin key below.
- **With the admin key that `az vm create --generate-ssh-keys` made** (in `~/.ssh` of the Cloud Shell session that ran `provision.sh`; gone if Cloud Shell had no storage):
  ```bash
  ssh azureuser@<host>
  ```
- **To add your own key as admin:**
  ```bash
  az vm user update -g bsky-xword -n xword -u azureuser --ssh-key-value "$(cat ~/.ssh/id_ed25519.pub)"
  ```

## Rotate the deploy key

If `DEPLOY_SSH_KEY` leaks or is lost:

```bash
ssh-keygen -t ed25519 -N '' -C bsky-xword-deploy -f deploy_key
az vm user update -g bsky-xword -n xword -u deploy --ssh-key-value "$(cat deploy_key.pub)"
cat deploy_key   # paste into DEPLOY_SSH_KEY, BEGIN/END lines included
rm deploy_key deploy_key.pub
```

`az vm user update` adds the key. To remove the old one, delete its line from `/home/deploy/.ssh/authorized_keys` on the VM.

## Cost

- **Where to look:** Azure portal → **Cost Management → Cost analysis**, scoped to the subscription. The student credit balance is on the Azure for Students page in the [Education hub](https://portal.azure.com/#view/Microsoft_Azure_Education/EducationMenuBlade/~/overview).
- **What to expect:** the VM hours are free (750 a month). The public IP and the disk draw on the $100 credit.
- **No billing risk:** if the credit runs out, the subscription is disabled, not billed.

## Tear down

Deletes the VM, disk, IP and backups. Players' results stay in their own repos (ADR 0005).

```bash
az group delete -n bsky-xword
```

Then delete the `DEPLOY_HOST` variable, so the Deploy workflow goes back to doing nothing.
