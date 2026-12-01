# Namecheap Support Chat — 2 Apr 2026

**Agent:** Dmytro S.
**Account:** gluckstaler

---

## Key Takeaways

- **Email storage limit on Stellar Plus shared hosting:** 10GB total across all email accounts (unlimited accounts, but 10GB combined). Not a strict hard cutoff — Dmytro said "there shouldn't be an issue if you host 10.5GB" but Legal/Abuse could theoretically reach out.
- **Sending limit:** 200 emails/hour on Stellar Plus (vs 1000/hr on Private Email Pro, 1500/hr on Ultimate)
- **Private Email vs cPanel Email differences:** https://www.namecheap.com/support/knowledgebase/article.aspx/9193/2179/
- **Subdomains:** cPanel supports subdomains for email at no extra cost. Private Email does not.
- **No extra cost** for cPanel Email — included with hosting.

## To make awesome-ux.ch/webmail work
1. Switch DNS from BasicDNS to Web Hosting DNS: https://www.namecheap.com/support/knowledgebase/article.aspx/767/10/how-to-change-dns-for-a-domain/
2. Wait ~1 hour for propagation
3. Install free SSL certificate: https://www.namecheap.com/support/knowledgebase/article.aspx/9387/2218/what-is-namecheap-ssl-and-how-do-i-use-it/
4. If SSL activation stuck >1 hour, contact SSL department

## Migration from Private Email to cPanel
- Recommended: use Thunderbird or Outlook as intermediary
- Connect both accounts via IMAP, drag-and-drop
- Thunderbird guides:
  - Transfer to cPanel: https://www.namecheap.com/support/knowledgebase/article.aspx/9404/2226/
  - Private Email setup: https://www.namecheap.com/support/knowledgebase/article.aspx/9186/2175/
- Outlook guides:
  - Transfer to cPanel: https://www.namecheap.com/support/knowledgebase/article.aspx/9403/2226/
  - Private Email setup: https://www.namecheap.com/support/knowledgebase/article.aspx/10687/2175/

## Acceptable Use Policy (AUP) — usage limits
- Reference: https://www.namecheap.com/legal/hosting/aup/
- **Email storage:** 10GB total across all cPanel accounts on shared/reseller hosting
- **Sending limits (per hour, per domain):** Stellar: 50, Stellar Plus: 300, Stellar Business: 1000
- **Email forwarders:** per mailbox limit applies
- **IMAP/POP3 checks:** up to 100/hour
- **IMAP connections:** up to 30 concurrent per IP
- **POP3 connections:** up to 10 concurrent per IP
- **SMTP connections:** up to 100 concurrent (whole server)
- **Other 10GB caps (separate):** multimedia files, archives/disk images, databases/SQL dumps, executables — each capped at 10GB independently
- **Enforcement note:** Dmytro confirmed the 10GB email cap is soft-enforced. "There shouldn't be an issue if you host 10.5GB" — Legal/Abuse only reaches out manually in edge cases.

## Direct server links (always work)
- cPanel webmail: https://premium707.web-hosting.com:2096
- cPanel admin: https://premium707.web-hosting.com:2083

## DNS zone editing in cPanel
- https://www.namecheap.com/support/knowledgebase/article.aspx/9256/29/how-to-edit-dns-zone-in-cpanel/

---

*Full chat transcript saved for reference.*
