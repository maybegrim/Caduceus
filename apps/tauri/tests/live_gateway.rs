use futures_util::StreamExt;
use caduceus_lib::gateway::GatewayClient;
use caduceus_lib::proxy::{start_proxy, ProxyConfig};
use std::path::PathBuf;
use std::sync::Arc;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

#[tokio::test]
#[ignore]
async fn live_gateway_ticket_http_and_ws_proxy() {
    let gateway = Arc::new(GatewayClient::new());
    let ep = gateway
        .ensure()
        .await
        .expect("live gateway ensure failed");
    println!("Discovered live gateway: {} (instance {})", ep.api_origin, ep.instance_id);

    let direct_ticket = gateway
        .mint_ticket("native-http", None, None)
        .await
        .expect("live named pipe ticket mint failed");
    assert!(!direct_ticket.is_empty());
    println!("Minted live native-http ticket (len={})", direct_ticket.len());

    let static_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("dist");
    let (port, handle) = start_proxy(ProxyConfig {
        gateway: gateway.clone(),
        dev_url: None,
        static_dir: Some(static_dir),
        session_token: "live-test-token".to_string(),
        app_handle: None,
        updater: None,
        backend_updater: None,
        close_to_tray: None,
    })
    .await
    .expect("start_proxy failed");

    let client = reqwest::Client::new();

    let html = client
        .get(format!("http://127.0.0.1:{}/", port))
        .send()
        .await
        .expect("GET / failed")
        .text()
        .await
        .expect("read html failed");
    assert!(html.contains("window.__HERMES_UI_SURFACE__=\"webapp\""));
    assert!(html.contains("live-test-token"));

    let profiles_resp = client
        .get(format!("http://127.0.0.1:{}/api/profiles", port))
        .header("Origin", format!("http://127.0.0.1:{}", port))
        .header("X-Hermes-Session-Token", "live-test-token")
        .send()
        .await
        .expect("GET /api/profiles failed");
    let status = profiles_resp.status();
    let profiles_body = profiles_resp.text().await.expect("read profiles body");
    println!("GET /api/profiles -> {} ({} bytes)", status, profiles_body.len());
    assert_eq!(status, reqwest::StatusCode::OK);
    let parsed_profiles: serde_json::Value =
        serde_json::from_str(&profiles_body).expect("profiles response must be JSON");
    assert!(parsed_profiles.is_object() || parsed_profiles.is_array());

    let sidebar_resp = client
        .get(format!(
            "http://127.0.0.1:{}/api/profiles/sessions/sidebar?recents_profile=all&recents_limit=20&cron_limit=50&messaging_limit=100&profile=default",
            port
        ))
        .header("Origin", format!("http://127.0.0.1:{}", port))
        .header("X-Hermes-Session-Token", "live-test-token")
        .send()
        .await
        .expect("GET /api/profiles/sessions/sidebar failed");
    let sidebar_status = sidebar_resp.status();
    let sidebar_body = sidebar_resp.text().await.expect("read sidebar body");
    println!(
        "GET /api/profiles/sessions/sidebar?recents_profile=all -> {} ({} bytes)",
        sidebar_status,
        sidebar_body.len()
    );
    assert_eq!(sidebar_status, reqwest::StatusCode::OK);
    let parsed_sidebar: serde_json::Value =
        serde_json::from_str(&sidebar_body).expect("sidebar response must be JSON");
    assert!(parsed_sidebar["recents"]["sessions"].is_array());
    assert!(parsed_sidebar["cron"]["sessions"].is_array());
    assert!(parsed_sidebar["messaging"]["sessions"].is_array());

    let cron_resp = client
        .get(format!("http://127.0.0.1:{}/api/cron/jobs?profile=all", port))
        .header("Origin", format!("http://127.0.0.1:{}", port))
        .header("X-Hermes-Session-Token", "live-test-token")
        .send()
        .await
        .expect("GET /api/cron/jobs?profile=all failed");
    let cron_status = cron_resp.status();
    let cron_body = cron_resp.text().await.expect("read cron body");
    println!(
        "GET /api/cron/jobs?profile=all -> {} ({} bytes)",
        cron_status,
        cron_body.len()
    );
    assert_eq!(cron_status, reqwest::StatusCode::OK);
    let parsed_cron: serde_json::Value =
        serde_json::from_str(&cron_body).expect("cron response must be JSON");
    assert!(parsed_cron.is_array());

    let ticket_resp = client
        .post(format!(
            "http://127.0.0.1:{}/api/webapp/socket-ticket?socket=gateway",
            port
        ))
        .header("X-Hermes-Session-Token", "live-test-token")
        .send()
        .await
        .expect("POST /api/webapp/socket-ticket failed");
    assert_eq!(ticket_resp.status(), reqwest::StatusCode::OK);
    let ticket_body = ticket_resp.text().await.expect("ticket body");
    let ticket_json: serde_json::Value =
        serde_json::from_str(&ticket_body).expect("ticket json");
    let ws_ticket = ticket_json["ticket"]
        .as_str()
        .expect("missing ticket field")
        .to_string();
    assert!(!ws_ticket.is_empty());
    println!("Minted live interactive WS ticket (len={})", ws_ticket.len());

    let ws_url = format!("ws://127.0.0.1:{}/api/ws?native_dial=browser", port);
    let mut ws_req = ws_url.into_client_request().expect("ws req");
    ws_req.headers_mut().insert(
        "sec-websocket-protocol",
        format!("hermes-gateway-v1, hermes-gateway-ticket.{}", ws_ticket)
            .parse()
            .unwrap(),
    );
    ws_req.headers_mut().insert(
        "origin",
        format!("http://127.0.0.1:{}", port).parse().unwrap(),
    );

    let (mut ws_stream, ws_resp) = tokio_tungstenite::connect_async(ws_req)
        .await
        .expect("WS connect through proxy failed");
    let negotiated = ws_resp
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    println!("WS connected, negotiated subprotocol: {}", negotiated);
    assert_eq!(negotiated, "hermes-gateway-v1");

    let first_msg = tokio::time::timeout(std::time::Duration::from_secs(5), ws_stream.next())
        .await
        .expect("timed out waiting for gateway.ready")
        .expect("ws stream ended")
        .expect("ws frame error");
    let text = first_msg.into_text().expect("expected text frame");
    println!("First WS frame from live gateway: {}", &text[..text.len().min(160)]);
    assert!(text.contains("gateway.ready"));

    let _ = ws_stream.close(None).await;
    handle.abort();
}
