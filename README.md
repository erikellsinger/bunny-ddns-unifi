# bunny-ddns-unifi

DynDNS bridge for [bunny.net](https://bunny.net) DNS, built for UniFi gateways. Bunny DNS has no native DynDNS endpoint, and UniFi's Dynamic DNS client (inadyn) speaks the classic Dyn protocol: a plain `GET` with HTTP basic auth. This standalone [Bunny Edge Script](https://bunny.net/edge-scripting) accepts the Dyn-style update request and translates it into Bunny DNS API calls, creating or updating your A record automatically.

## Setup

### 1. Create a scoped API key

In the bunny.net dashboard, go to **Account Settings → API → Scoped API Keys → Create**:

- **Permissions:** `DnsZone.Read` + `DnsZone.Update`
- **Resources:** lock the key to your DNS zone only
- **Expiry:** none — this is a long-lived service
- **IP restriction:** leave it off. The script runs on Bunny's edge, so its API calls
  come from Bunny's own infrastructure IPs, which you can't predict. An IP-locked
  key will break the bridge.

### 2. Find your DNS zone ID

Open **DNS → yourdomain.com** and note the numeric zone ID from the dashboard URL.

### 3. Deploy the script

**Option A — GitHub integration (recommended):**

1. Fork or push this repo to your own GitHub account.
2. In the bunny.net dashboard: **Edge Platform → Scripting → Add Script → Deploy and edit with GitHub**.
3. Grant the bunny.net GitHub app access to your repo and select it. The defaults
   are fine for this single-file script; the entry file is `main.ts`.
4. Bunny creates the deployment workflow (`.github/workflows/release-on-bunny.yml`)
   and deploys. Every push to `main` redeploys automatically.

**Option B — dashboard editor:**

Copy `main.ts` into a new standalone script via **Add Script → Deploy and edit on Bunny.net**.

Either way, note the script's default `*.bunny.net` hostname — you'll need it below.

### 4. Configure the script environment

On the script in the dashboard, under **Env Configuration**:

| Type     | Name             | Value                                            |
| -------- | ---------------- | ------------------------------------------------ |
| Variable | `ZoneId`         | your DNS zone ID from step 2                     |
| Secret   | `BunnyAccessKey` | the scoped API key from step 1                   |
| Secret   | `DdnsUser`       | any username (UniFi will send this)              |
| Secret   | `DdnsPass`       | any strong password (UniFi will send this)       |

### 5. Test before touching UniFi

```bash
curl "https://<script-host>/nic/update?hostname=home.example.com&myip=203.0.113.10" \
  -u <DdnsUser>:<DdnsPass>
```

| Response                  | Meaning                                            |
| ------------------------- | -------------------------------------------------- |
| `good 203.0.113.10`       | Record created or updated                          |
| `nochg 203.0.113.10`      | Record already had that IP                        |
| `badauth`                 | Wrong username/password (check the secrets)       |
| `notzone`                 | Hostname is not inside the configured zone        |
| `zone error <code>`       | API key problem (check permissions / zone lock)   |

### 6. Configure UniFi

**Settings → Internet → WAN → Dynamic DNS → Create New Dynamic DNS:**

| Field    | Value                                                         |
| -------- | ------------------------------------------------------------- |
| Service  | Custom                                                         |
| Hostname | `home.example.com`                                             |
| Username | your `DdnsUser`                                               |
| Password | your `DdnsPass`                                                |
| Server   | `<script-host>/nic/update?hostname=%h&myip=%i`                 |

**Important:** no `https://` prefix in the Server field. UniFi splits that value
into host and path for inadyn, and a scheme prefix makes inadyn try to connect
to a host named `https`. Just hostname + path.

## Testing without waiting for an IP change

UniFi only fires the DynDNS update when the WAN IP actually changes — not on
reboot. To force an update immediately, SSH into the gateway:

```bash
ls /run/ddns-*-inadyn.conf        # find your WAN interface's config file
/usr/sbin/inadyn -n -s -C -f /run/ddns-eth4-inadyn.conf -1 -l debug --foreground
```

Replace `eth4` with your interface. Look for `good <ip>` in the output.

On the very first run you may see `Failed resolving hostname home.example.com` —
that's normal, it just means the record doesn't exist yet.
