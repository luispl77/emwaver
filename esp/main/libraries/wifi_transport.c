#include "wifi_transport.h"

#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "command_registry.h"
#include "emw_target.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "freertos/task.h"
#include "nvs.h"
#include "sampler.h"
#include "sdkconfig.h"
#include "firmware_version.h"
#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
#include "air_transport.h"
#endif

#ifndef EMWAVER_ENABLE_WIFI_TRANSPORT
#ifdef CONFIG_EMWAVER_ENABLE_WIFI_TRANSPORT
#define EMWAVER_ENABLE_WIFI_TRANSPORT CONFIG_EMWAVER_ENABLE_WIFI_TRANSPORT
#else
#define EMWAVER_ENABLE_WIFI_TRANSPORT 1
#endif
#endif

#define WIFI_NAMESPACE "emw_wifi"
#define WIFI_KEY_SSID "ssid"
#define WIFI_KEY_PASS "pass"
#define WIFI_KEY_HOST "hostname"
#define WIFI_MAX_SSID 32u
#define WIFI_MAX_PASS 64u
#define WIFI_MAX_HOST 32u
#define WIFI_RECONNECT_BASE_MS 1000u
#define WIFI_RECONNECT_MAX_MS 30000u

typedef struct {
    char ssid[WIFI_MAX_SSID + 1u];
    char password[WIFI_MAX_PASS + 1u];
    char hostname[WIFI_MAX_HOST + 1u];
} wifi_transport_config_t;

static const char *TAG = "WIFI_TRANSPORT";
static QueueHandle_t s_cmd_queue;
static wifi_transport_config_t s_config;
static bool s_has_config;
static bool s_netif_ready;
static bool s_station_started;
static bool s_station_online;
static uint8_t s_reconnect_attempt;
static bool s_reconnect_pending;
static bool s_suppress_next_disconnect_reconnect;
static bool s_runtime_suspended;
static uint16_t s_last_disconnect_reason;
static char s_station_ip[16];
static uint8_t s_station_ipv4[4];

static void wifi_register_commands(void);
static void wifi_provision_command(const char *ssid, const char *password, const char *relay);
static void wifi_clear_command(void);
static void wifi_status_command(void);
static bool load_config(wifi_transport_config_t *out);
static esp_err_t save_config(const wifi_transport_config_t *config);
static bool config_field_fits(const char *value, size_t max_len);
static void default_hostname(char *out, size_t out_len);
static bool is_valid_hostname(const char *hostname);
static void start_station(void);
static void wifi_event_handler(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data);
static void wifi_reconnect_task(void *arg);

void wifi_transport_init(QueueHandle_t cmd_queue)
{
    s_cmd_queue = cmd_queue;
    wifi_register_commands();

#if EMWAVER_ENABLE_WIFI_TRANSPORT
    s_has_config = load_config(&s_config);
    if (!s_has_config) {
        ESP_LOGI(TAG, "Wi-Fi transport waiting for local provisioning");
        return;
    }
    start_station();
#else
    ESP_LOGI(TAG, "Wi-Fi transport disabled at compile time");
#endif
}

esp_err_t wifi_transport_provision(const char *ssid, const char *password)
{
    if (!config_field_fits(ssid, WIFI_MAX_SSID) ||
        !config_field_fits(password, WIFI_MAX_PASS)) {
        return ESP_ERR_INVALID_ARG;
    }

    wifi_transport_config_t config = {0};
    strlcpy(config.ssid, ssid ? ssid : "", sizeof(config.ssid));
    strlcpy(config.password, password ? password : "", sizeof(config.password));
    default_hostname(config.hostname, sizeof(config.hostname));

    if (config.ssid[0] == '\0') {
        return ESP_ERR_INVALID_ARG;
    }

    esp_err_t err = save_config(&config);
    if (err != ESP_OK) {
        return err;
    }

    s_config = config;
    s_has_config = true;
#if EMWAVER_ENABLE_WIFI_TRANSPORT
    start_station();
#endif
    return ESP_OK;
}

esp_err_t wifi_transport_clear_config(void)
{
    nvs_handle_t nvs = 0;
    esp_err_t err = nvs_open(WIFI_NAMESPACE, NVS_READWRITE, &nvs);
    if (err == ESP_OK) {
        (void)nvs_erase_all(nvs);
        err = nvs_commit(nvs);
        nvs_close(nvs);
    }
    if (err == ESP_OK) {
        memset(&s_config, 0, sizeof(s_config));
        s_has_config = false;
        s_station_online = false;
        s_reconnect_attempt = 0;
        s_reconnect_pending = false;
        s_suppress_next_disconnect_reconnect = false;
        s_last_disconnect_reason = 0;
        s_station_ip[0] = '\0';
        memset(s_station_ipv4, 0, sizeof(s_station_ipv4));
#if EMWAVER_ENABLE_WIFI_TRANSPORT
        (void)esp_wifi_disconnect();
        (void)esp_wifi_stop();
        s_station_started = false;
#endif
    }
    return err;
}

void wifi_transport_suspend_runtime(void)
{
#if EMWAVER_ENABLE_WIFI_TRANSPORT
    s_runtime_suspended = true;
    s_station_online = false;
    s_station_started = false;
    s_reconnect_attempt = 0;
    s_reconnect_pending = false;
    s_suppress_next_disconnect_reconnect = true;
    s_last_disconnect_reason = 0;
    s_station_ip[0] = '\0';
    memset(s_station_ipv4, 0, sizeof(s_station_ipv4));
    if (s_netif_ready) {
        (void)esp_wifi_disconnect();
        (void)esp_wifi_stop();
    }
#endif
}

void wifi_transport_resume_runtime(void)
{
#if EMWAVER_ENABLE_WIFI_TRANSPORT
    if (!s_runtime_suspended) {
        return;
    }
    s_runtime_suspended = false;
    s_suppress_next_disconnect_reconnect = false;
    if (s_has_config) {
        start_station();
    }
#endif
}

bool wifi_transport_is_provisioned(void)
{
    return s_has_config;
}

bool wifi_transport_is_session_connected(void)
{
    // The Air is outbound-only; there is no inbound LAN control session.
    return false;
}

bool wifi_transport_is_station_online(void)
{
    return s_station_online;
}

bool wifi_transport_is_reconnecting(void)
{
    return s_reconnect_pending;
}

uint16_t wifi_transport_last_disconnect_reason(void)
{
    return s_last_disconnect_reason;
}

bool wifi_transport_station_ipv4(uint8_t out[4])
{
    if (!out || !s_station_online || s_station_ip[0] == '\0') {
        return false;
    }
    memcpy(out, s_station_ipv4, sizeof(s_station_ipv4));
    return true;
}

static void wifi_register_commands(void)
{
    (void)register_command(
        "wifi provision",
        (void *)wifi_provision_command,
        (const cmd_arg_spec_t[]){
            {"ssid", CMD_ARG_STRING, true},
            {"password", CMD_ARG_STRING, true},
            {"relay", CMD_ARG_STRING, false},
            {NULL, CMD_ARG_DONE, false},
        });
    (void)register_command("wifi clear", (void *)wifi_clear_command, (const cmd_arg_spec_t[]){{NULL, CMD_ARG_DONE, false}});
    (void)register_command("wifi status", (void *)wifi_status_command, (const cmd_arg_spec_t[]){{NULL, CMD_ARG_DONE, false}});
}

static void wifi_provision_command(const char *ssid, const char *password, const char *relay)
{
    if (wifi_transport_provision(ssid, password) != ESP_OK) {
        command_send_err("wifi nvs");
        return;
    }
#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
    if (relay && relay[0] != '\0') {
        if (air_transport_set_relay_uri(relay) != ESP_OK) {
            command_send_err("relay uri");
            return;
        }
    }
#else
    (void)relay;
#endif
    command_send_ok((const uint8_t *)"wifi provisioned", strlen("wifi provisioned"));
}

static void wifi_clear_command(void)
{
    if (wifi_transport_clear_config() != ESP_OK) {
        command_send_err("wifi clear");
        return;
    }
    command_send_ok((const uint8_t *)"wifi cleared", strlen("wifi cleared"));
}

static void wifi_status_command(void)
{
    char status[200];
    const uint16_t reason = s_last_disconnect_reason;
    const char *ip = s_station_ip[0] != '\0' ? s_station_ip : "none";
    const char *ssid = s_config.ssid[0] != '\0' ? s_config.ssid : "none";
    const char *host = s_config.hostname[0] != '\0' ? s_config.hostname : "none";
    const bool runtime_running = sampler_is_sampling() || sampler_is_transmitting();
#if defined(CONFIG_EMWAVER_AIR_TRANSPORT) && CONFIG_EMWAVER_AIR_TRANSPORT
    const char *relay = air_transport_is_connected() ? "connected" : "disconnected";
#else
    const char *relay = "n/a";
#endif
    // Human-readable key=value status. Labels describe the two legs of the link:
    //   link  — the Air's Wi-Fi station association (online once it has an IP)
    //   relay — the outbound wss session to emwaver.ai (what pairs the browser)
    // `reason` is the last Wi-Fi disconnect reason code (0 = none).
    snprintf(
        status,
        sizeof(status),
        "wifi=%s link=%s relay=%s ssid=%s ip=%s host=%s runtime=%s reconnect=%s reason=%u",
        s_has_config ? "provisioned" : "unprovisioned",
        s_station_online ? "online" : "offline",
        relay,
        ssid,
        ip,
        host,
        runtime_running ? "running" : "idle",
        s_reconnect_pending ? "reconnecting" : "stable",
        (unsigned)reason
    );
    command_send_ok_str(status);
}

static bool load_config(wifi_transport_config_t *out)
{
    if (!out) {
        return false;
    }
    memset(out, 0, sizeof(*out));
    nvs_handle_t nvs = 0;
    if (nvs_open(WIFI_NAMESPACE, NVS_READONLY, &nvs) != ESP_OK) {
        return false;
    }
    size_t ssid_len = sizeof(out->ssid);
    size_t pass_len = sizeof(out->password);
    size_t host_len = sizeof(out->hostname);
    esp_err_t err = nvs_get_str(nvs, WIFI_KEY_SSID, out->ssid, &ssid_len);
    if (err == ESP_OK) {
        (void)nvs_get_str(nvs, WIFI_KEY_PASS, out->password, &pass_len);
        (void)nvs_get_str(nvs, WIFI_KEY_HOST, out->hostname, &host_len);
    }
    nvs_close(nvs);
    if (out->hostname[0] == '\0' || !is_valid_hostname(out->hostname)) {
        default_hostname(out->hostname, sizeof(out->hostname));
    }
    return err == ESP_OK && out->ssid[0] != '\0';
}

static esp_err_t save_config(const wifi_transport_config_t *config)
{
    nvs_handle_t nvs = 0;
    esp_err_t err = nvs_open(WIFI_NAMESPACE, NVS_READWRITE, &nvs);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_str(nvs, WIFI_KEY_SSID, config->ssid);
    if (err == ESP_OK) err = nvs_set_str(nvs, WIFI_KEY_PASS, config->password);
    if (err == ESP_OK) err = nvs_set_str(nvs, WIFI_KEY_HOST, config->hostname);
    if (err == ESP_OK) err = nvs_commit(nvs);
    nvs_close(nvs);
    return err;
}

static bool config_field_fits(const char *value, size_t max_len)
{
    return !value || strlen(value) <= max_len;
}

static void default_hostname(char *out, size_t out_len)
{
    uint8_t mac[6] = {0};
    if (esp_efuse_mac_get_default(mac) == ESP_OK) {
        snprintf(out, out_len, "emwaver-%02x%02x", mac[4], mac[5]);
    } else {
        strlcpy(out, "emwaver-esp32", out_len);
    }
}

static bool is_valid_hostname(const char *hostname)
{
    if (!hostname || hostname[0] == '\0') {
        return false;
    }

    const size_t len = strlen(hostname);
    if (len > WIFI_MAX_HOST || hostname[0] == '-' || hostname[len - 1u] == '-') {
        return false;
    }

    for (size_t i = 0; i < len; ++i) {
        const char c = hostname[i];
        const bool is_digit = c >= '0' && c <= '9';
        const bool is_lower = c >= 'a' && c <= 'z';
        if (!is_digit && !is_lower && c != '-') {
            return false;
        }
    }
    return true;
}

static void start_station(void)
{
    if (!s_has_config) {
        return;
    }
    if (!s_netif_ready) {
        ESP_ERROR_CHECK(esp_netif_init());
        esp_err_t err = esp_event_loop_create_default();
        if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) {
            ESP_ERROR_CHECK(err);
        }
        (void)esp_netif_create_default_wifi_sta();
        wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
        ESP_ERROR_CHECK(esp_wifi_init(&init));
        ESP_ERROR_CHECK(esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event_handler, NULL, NULL));
        ESP_ERROR_CHECK(esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, wifi_event_handler, NULL, NULL));
        s_netif_ready = true;
    }

    wifi_config_t wifi_config = {0};
    strlcpy((char *)wifi_config.sta.ssid, s_config.ssid, sizeof(wifi_config.sta.ssid));
    strlcpy((char *)wifi_config.sta.password, s_config.password, sizeof(wifi_config.sta.password));
    wifi_config.sta.threshold.authmode = WIFI_AUTH_WPA2_PSK;
    if (s_config.password[0] == '\0') {
        wifi_config.sta.threshold.authmode = WIFI_AUTH_OPEN;
    }

    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    if (s_station_started) {
        s_station_online = false;
        s_reconnect_attempt = 0;
        s_reconnect_pending = false;
        s_suppress_next_disconnect_reconnect = true;
        s_last_disconnect_reason = 0;
        s_station_ip[0] = '\0';
        memset(s_station_ipv4, 0, sizeof(s_station_ipv4));
        (void)esp_wifi_disconnect();
    }
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &wifi_config));
    if (!s_station_started) {
        ESP_ERROR_CHECK(esp_wifi_start());
        s_station_started = true;
        ESP_LOGI(TAG, "Wi-Fi station starting for SSID '%s'", s_config.ssid);
    } else {
        esp_err_t err = esp_wifi_connect();
        if (err != ESP_OK && err != ESP_ERR_WIFI_STATE) {
            ESP_ERROR_CHECK(err);
        }
        ESP_LOGI(TAG, "Wi-Fi station reconnecting for SSID '%s'", s_config.ssid);
    }
}

static void wifi_event_handler(void *arg, esp_event_base_t event_base, int32_t event_id, void *event_data)
{
    (void)arg;
    if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_START) {
        s_station_started = true;
        (void)esp_wifi_connect();
    } else if (event_base == WIFI_EVENT && event_id == WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *disconnected = (const wifi_event_sta_disconnected_t *)event_data;
        s_last_disconnect_reason = disconnected ? (uint16_t)disconnected->reason : 0u;
        s_station_online = false;
        s_station_ip[0] = '\0';
        memset(s_station_ipv4, 0, sizeof(s_station_ipv4));
        if (s_suppress_next_disconnect_reconnect) {
            s_last_disconnect_reason = 0;
            s_suppress_next_disconnect_reconnect = false;
            return;
        }
        if (s_has_config && !s_reconnect_pending) {
            s_reconnect_pending = true;
            if (xTaskCreate(wifi_reconnect_task, "wifi_reconnect", 2048, NULL, 4, NULL) != pdPASS) {
                ESP_LOGW(TAG, "failed to start Wi-Fi reconnect task; reconnecting immediately");
                s_reconnect_pending = false;
                (void)esp_wifi_connect();
            }
        }
    } else if (event_base == IP_EVENT && event_id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *got_ip = (const ip_event_got_ip_t *)event_data;
        if (got_ip) {
            snprintf(s_station_ip, sizeof(s_station_ip), IPSTR, IP2STR(&got_ip->ip_info.ip));
            s_station_ipv4[0] = esp_ip4_addr1_16(&got_ip->ip_info.ip);
            s_station_ipv4[1] = esp_ip4_addr2_16(&got_ip->ip_info.ip);
            s_station_ipv4[2] = esp_ip4_addr3_16(&got_ip->ip_info.ip);
            s_station_ipv4[3] = esp_ip4_addr4_16(&got_ip->ip_info.ip);
        } else {
            s_station_ip[0] = '\0';
            memset(s_station_ipv4, 0, sizeof(s_station_ipv4));
        }
        s_station_online = true;
        s_reconnect_attempt = 0;
        s_reconnect_pending = false;
        s_last_disconnect_reason = 0;
        // The Air's outbound relay transport dials on GOT_IP; there is no
        // inbound LAN server to start here.
    }
}

static void wifi_reconnect_task(void *arg)
{
    (void)arg;
    uint32_t delay_ms = WIFI_RECONNECT_BASE_MS;
    for (uint8_t i = 0; i < s_reconnect_attempt && delay_ms < WIFI_RECONNECT_MAX_MS; ++i) {
        delay_ms *= 2u;
        if (delay_ms > WIFI_RECONNECT_MAX_MS) {
            delay_ms = WIFI_RECONNECT_MAX_MS;
        }
    }
    if (s_reconnect_attempt < 8u) {
        s_reconnect_attempt++;
    }
    ESP_LOGW(TAG, "Wi-Fi disconnected; reconnecting in %u ms", (unsigned)delay_ms);
    vTaskDelay(pdMS_TO_TICKS(delay_ms));
    s_reconnect_pending = false;
    if (s_has_config) {
        (void)esp_wifi_connect();
    }
    vTaskDelete(NULL);
}
