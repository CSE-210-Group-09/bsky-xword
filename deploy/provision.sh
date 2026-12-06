#!/bin/bash
# Creates the VM (ADR 0014). Run once, in Azure Cloud Shell (Bash), from a
# clone of this repo, signed in to the Azure for Students subscription.
#   ./deploy/provision.sh <dns-label> [region] [size]
# The site will be https://<dns-label>.<region>.cloudapp.azure.com
# Azure for Students covers 750 hours a month of Standard_B1s or
# Standard_B2ats_v2 (both x86). If one is out of capacity, try the other or
# another region.
set -euo pipefail
label=${1:?usage: provision.sh <dns-label> [region] [size]}
region=${2:-westus2}
size=${3:-Standard_B1s}
group=bsky-xword
vm=xword
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)

ssh-keygen -q -t ed25519 -N '' -C bsky-xword-deploy -f "$work/deploy_key"
sed "s|__DEPLOY_PUBKEY__|$(cat "$work/deploy_key.pub")|" "$here/cloud-init.yaml" > "$work/cloud-init.yaml"

# The group only holds resources; it can sit in a different region from them.
if [ "$(az group exists --name "$group")" != true ]; then
  az group create --name "$group" --location "$region" --output none
fi
az vm create \
  --resource-group "$group" --name "$vm" --location "$region" \
  --image Ubuntu2404 --size "$size" \
  --admin-username azureuser --generate-ssh-keys \
  --public-ip-sku Standard --public-ip-address-dns-name "$label" \
  --storage-sku StandardSSD_LRS --os-disk-size-gb 30 \
  --custom-data "$work/cloud-init.yaml" \
  --output none
az vm open-port --resource-group "$group" --name "$vm" --port 80,443 --priority 1010 --output none

host="$label.$region.cloudapp.azure.com"
echo "Waiting for first-boot setup to finish (a few minutes)..."
az vm run-command invoke --resource-group "$group" --name "$vm" --command-id RunShellScript \
  --scripts "cloud-init status --wait >/dev/null; docker --version; docker compose version" \
  --query 'value[0].message' --output tsv
# Read the host key over Azure's authenticated channel instead of trusting
# whatever answers on port 22 the first time.
hostkey=$(az vm run-command invoke --resource-group "$group" --name "$vm" --command-id RunShellScript \
  --scripts "cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub" \
  --query 'value[0].message' --output tsv | grep '^ssh-ed25519 ')

cat <<MSG

VM ready: $host

Add these in GitHub (Settings > Secrets and variables > Actions):
  variable DEPLOY_HOST        = $host
  secret   DEPLOY_SSH_KEY     = the private key below
  secret   DEPLOY_KNOWN_HOSTS = $host $hostkey

----- DEPLOY_SSH_KEY -----
$(cat "$work/deploy_key")
--------------------------
MSG
rm -rf "$work"
