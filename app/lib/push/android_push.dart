import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:http/http.dart' as http;

import 'gateway_client.dart';
import 'push_service.dart';

const _configuration = MethodChannel('dev.krill.app/push');
const _initialization = InitializationSettings(
  android: AndroidInitializationSettings('ic_krill_notification'),
);

class AndroidPush {
  AndroidPush._(this.service, this._notifications, this._permissionFlag);

  final PushService service;
  final FlutterLocalNotificationsPlugin _notifications;
  final File _permissionFlag;
  final _taps = StreamController<PushTap>.broadcast();
  PushTap? _initialTap;
  bool _asking = false;

  Stream<PushTap> get taps => _taps.stream;

  PushTap? takeInitialTap() {
    final tap = _initialTap;
    _initialTap = null;
    return tap;
  }

  static Future<AndroidPush?> initialize(Directory appDirectory) async {
    if (!Platform.isAndroid) return null;
    try {
      final configured = await _configuration.invokeMethod<bool>('configured');
      if (configured != true) return null;
      await Firebase.initializeApp();
      FirebaseMessaging.onBackgroundMessage(krillFirebaseBackgroundMessage);
      final messaging = FirebaseMessaging.instance;
      final plugin = FlutterLocalNotificationsPlugin();
      final push = AndroidPush._(
        PushService(
          gateway: GatewayClient(client: http.Client()),
          getToken: messaging.getToken,
          file: File('${appDirectory.path}/push_registrations.json'),
        ),
        plugin,
        File('${appDirectory.path}/push_permission'),
      );
      await plugin.initialize(
        settings: _initialization,
        onDidReceiveNotificationResponse: (response) {
          if (PushTap.fromPayload(response.payload) case final tap?) {
            push._taps.add(tap);
          }
        },
      );
      final launch = await plugin.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp ?? false) {
        push._initialTap = PushTap.fromPayload(
          launch?.notificationResponse?.payload,
        );
      }
      FirebaseMessaging.onMessage.listen(
        (message) => unawaited(
          _showNotification(plugin, message.data).catchError((Object _) {}),
        ),
      );
      messaging.onTokenRefresh.listen(
        (token) => unawaited(
          push.service.tokenChanged(token).catchError((Object _) {}),
        ),
      );
      return push;
    } on Exception {
      return null;
    }
  }

  Future<void> requestPermissionOnce() async {
    if (_asking) return;
    _asking = true;
    try {
      if (await _permissionFlag.exists()) return;
      await _permissionFlag.parent.create(recursive: true);
      await _permissionFlag.writeAsString('requested', flush: true);
      await _notifications
          .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin
          >()
          ?.requestNotificationsPermission();
    } catch (_) {
      // The app and pairing remain usable when notifications are unavailable.
    } finally {
      _asking = false;
    }
  }
}

@pragma('vm:entry-point')
Future<void> krillFirebaseBackgroundMessage(RemoteMessage message) async {
  WidgetsFlutterBinding.ensureInitialized();
  DartPluginRegistrant.ensureInitialized();
  await Firebase.initializeApp();
  final notifications = FlutterLocalNotificationsPlugin();
  await notifications.initialize(settings: _initialization);
  await _showNotification(notifications, message.data);
}

Future<void> _showNotification(
  FlutterLocalNotificationsPlugin notifications,
  Map<String, dynamic> data,
) async {
  if (data case {
    'v': '1',
    'kind': final String kind,
    'daemon': final String daemon,
    'term': final String term,
  }) {
    if (!RegExp(r'^[A-Za-z0-9_-]{22}$').hasMatch(daemon)) return;
    final language = PlatformDispatcher.instance.locale.languageCode;
    final body = notificationText(kind, language);
    if (body == null) return;
    await notifications.show(
      id: '$daemon:$term:$kind'.hashCode & 0x7fffffff,
      title: 'Krill',
      body: body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          'krill_agent_events',
          language == 'ko' ? '에이전트 알림' : 'Agent notifications',
          importance: Importance.high,
          priority: Priority.high,
        ),
      ),
      payload: jsonEncode({'daemon': daemon, 'term': term}),
    );
  }
}
