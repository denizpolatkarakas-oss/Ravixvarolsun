# RAVİX VAROLSUN !

**RAVİX VAROLSUN !**, Discord mesaj otomasyonlarını güvenli webhook entegrasyonu üzerinden yönetmek için tasarlanmış sade ve profesyonel bir kontrol panelidir. Yerel Node.js/SQLite ortamında ve **Cloudflare Workers + Cloudflare D1 + Cron Triggers** altyapısında çalışacak şekilde geliştirilmiştir.

---

## Özellikler

- **Kullanıcı Kimlik Doğrulama ve İzolasyon**: E-posta ve şifre ile kayıt/giriş, PBKDF2-SHA256 parola özetleme, `HttpOnly; Secure; SameSite=None` oturum çerezleri ve kullanıcı bazlı veri izolasyonu.
- **Discord OAuth2 ve Sunucu/Kanal Erişimi**: Kullanıcılar Discord hesaplarını OAuth2 (`identify guilds`) ile bağlayarak sunucularını görüntüler; yalnızca yetkili oldukları sunucu ve kanalları seçebilir.
- **Güvenli Webhook Yönetimi**: Kullanıcılar kendi Discord Webhook bağlantılarını ekler, doğrular, pasifleştirir veya siler. Webhook adresleri sunucuda (isteğe bağlı AES-256-GCM şifreleme ile) saklanır ve istemci tarafına asla açık metin olarak gönderilmez.
- **Webhook Tabanlı Sunucu Zamanlayıcısı**: Otomatik mesajlar **yalnızca** kullanıcının yapılandırdığı Discord Webhook entegrasyonu üzerinden gönderilir. Kullanıcı tarayıcıyı kapatsa bile sunucu zamanlayıcısı / Cloudflare Cron Triggers çalışmaya devam eder.
- **Hız Sınırları ve Çift Gönderim Koruması**: Atomik veritabanı kilidi (`is_processing`), `idempotency_key` tekillik kısıtı, Discord `429 Retry-After` yönetimi ve kanal kuralları (`min_interval_minutes`, `max_messages_per_hour`, `is_restricted`) uygulanır.
- **Yönetim Alanı**: Kayıtlı kullanıcıları listeleme/engelleme/etkinleştirme, aktif otomasyonları izleme ve durdurma, tüm gönderim kayıtlarını inceleme, kanal kuralları belirleme ve sistem hata kayıtlarını görüntüleme.

---

## Gerekli Ortam Değişkenleri ve Gizli Anahtarlar

| Değişken | Açıklama |
| :--- | :--- |
| `DISCORD_CLIENT_ID` | Discord Developer Portal uygulamanızın Client ID değeri |
| `DISCORD_CLIENT_SECRET` | Discord Developer Portal uygulamanızın Client Secret değeri |
| `APP_URL` | Uygulamanın yayınlandığı tam URL (`https://...`) |
| `DISCORD_BOT_TOKEN` | *(Opsiyonel)* Kanal adlarını ve yavaş mod sürelerini otomatik çözümlemek için Discord Bot Token |
| `WEBHOOK_ENCRYPTION_KEY` | *(Opsiyonel)* Webhook URL'lerini veritabanında AES-256-GCM ile şifrelemek için sunucu gizli anahtarı |
| `ADMIN_EMAIL` | *(Opsiyonel)* Belirtilen e-posta ile kayıt olan kullanıcıya otomatik yönetici rolü verir (boşsa ilk kullanıcı yönetici olur) |

### Discord Developer Portal Ayarları

1. [Discord Developer Portal](https://discord.com/developers/applications) üzerinden uygulamanızı açın.
2. **OAuth2 > General > Redirects** bölümüne callback adresinizi ekleyin:
   - `https://<UYGULAMA_ALAN_ADINIZ>/auth/callback`
3. Discord sunucunuzda mesaj göndermek istediğiniz kanalın **Entegrasyonlar > Webhook'lar** bölümünden bir Webhook oluşturup adresini paneldeki **Webhook Bağlantıları** sekmesine ekleyin.

---

## Yerel Geliştirme (Node.js + SQLite)

1. Bağımlılıkları yükleyin:
   ```bash
   npm install
   ```
2. `.env` dosyanızı `.env.example` örneğine göre oluşturun.
3. Sunucuyu başlatın (`migrations/0001_init.sql` ve `migrations/0002_webhooks.sql` dosyaları `data/ravix.sqlite` üzerine sırayla uygulanır):
   ```bash
   npm run dev
   ```

---

## Cloudflare Workers + D1 Üzerinde Yayınlama (Deploy)

1. **Cloudflare D1 Veritabanı Bağlantısı (`wrangler.toml`):**
   `wrangler.toml` dosyası `ravixvarolsun` Worker adı, `DB` binding adı, `ravix_varolsun_db` veritabanı adı ve `050a796a-173e-46bd-b4e2-86d0b5001a5a` veritabanı kimliği ile yapılandırılmıştır.

2. **Veritabanı Migrasyonlarını Uygulama:**
   ```bash
   npx wrangler d1 migrations apply ravix_varolsun_db --remote
   ```

3. **Gizli Anahtarları (Cloudflare Secrets) Tanımlama:**
   ```bash
   npx wrangler secret put DISCORD_CLIENT_ID
   npx wrangler secret put DISCORD_CLIENT_SECRET
   npx wrangler secret put APP_URL
   # Opsiyonel güvenlik ve kanal çözümleme anahtarları:
   npx wrangler secret put WEBHOOK_ENCRYPTION_KEY
   npx wrangler secret put DISCORD_BOT_TOKEN
   npx wrangler secret put ADMIN_EMAIL
   ```

4. **Frontend Derlemesi ve Cloudflare Deploy:**
   ```bash
   npm run build
   npx wrangler deploy
   ```

`wrangler.toml` içerisindeki `[triggers] crons = ["* * * * *"]` ayarı sayesinde Cloudflare Cron Triggers her dakika `worker/index.ts` içindeki `scheduled` işleyicisini çalıştırır.
