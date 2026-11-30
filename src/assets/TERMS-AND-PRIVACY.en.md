## Terms of Service

### 1. Introduction

Welcome to Uptime Watch, an application that helps monitor website availability, response times, and incidents. These Terms apply when you access or use the application. Operator: Group 3. Effective date: November 2, 2026.

### 2. Acceptance and Scope of Service

By registering, signing in, or continuing to use the application, you confirm that you have read and agree to these Terms of Service and the Privacy Policy. If you do not agree, please stop using the application.

Uptime Watch provides tools to send scheduled or user-initiated URL checks, store check results, display reports, and optionally send email notifications or analyze incidents using an AI service. Available features depend on the system's configuration and operational status.

### 3. Accounts and Security

You must provide accurate information, keep your sign-in credentials confidential, and take responsibility for activity under your account. Notify the operator if you discover unauthorized access to or use of your account.

Administrators may create, assign roles to, lock, or delete accounts and assign websites to users. Users may only view data for websites assigned to them. Do not share accounts or attempt to bypass access restrictions.

### 4. Rights and Responsibilities When Using the Service

You may configure only URLs that you own, manage, or are authorized by their owners to monitor. You are responsible for ensuring that checks do not violate third-party rights, the terms of the target website, or applicable laws.

Do not use the application to overload or disrupt services, perform unauthorized scans, gain unauthorized access to networks or systems, submit unlawful content, or interfere with the application or other users. The operator may restrict or terminate access if a violation is detected.

### 5. Check Results and Notifications

Check results reflect data collected at the time of each check and may be affected by networks, DNS, website configuration, servers, and third-party services. Reports, alerts, and automated analyses are provided for reference only. They do not guarantee that a website will always be available and do not replace your own monitoring or professional assessment.

Email alerts and AI analysis operate only when configured and depend on the relevant providers. Notifications may be delayed, filtered as spam, or not delivered. Do not rely on them as the sole channel for situations requiring an urgent response.

### 6. Data and Ownership

You retain rights to the information and URLs you provide. You authorize the application to process that data as necessary to provide monitoring, reporting, and alerting features. The application's interface, source code, name, and documentation belong to their respective owners; these Terms do not transfer any intellectual property rights to you.

### 7. Service Availability and Changes

The operator makes efforts to maintain the application but does not guarantee uninterrupted service, error-free operation, or continuous data availability. The application may be maintained, updated, suspended, or changed. When practicable, the operator will provide advance notice of significant changes.

### 8. Limitation of Liability

To the extent permitted by law, the operator is not liable for damages arising from monitored websites, incorrect configuration, network interruptions, third-party services, undelivered notifications, or treating check results as an absolute guarantee. This section does not exclude liability that cannot be excluded by law.

### 9. Suspension, Termination, and Updates to These Terms

You may stop using the application at any time. The operator may suspend or terminate an account when necessary to protect the system or users, or to address a violation. These Terms may be updated from time to time; the new version and its effective date will be posted here. Continuing to use the application after the effective date means that you accept the updated Terms.

### 10. Contact

If you have questions about these Terms of Service, contact: vuongnamkhanh2708@gmail.com.

## Privacy Policy

### 1. Introduction

This Policy explains how Uptime Watch collects, uses, stores, and protects information when you use the application. Data processing operator: Group 3. Effective date: November 2, 2026.

### 2. Information Processed

Depending on the features you use, the application may process:

- Account information: username, email address, role, account status, and creation or update times.
- Authentication information: passwords are processed into salted hashes; the application does not store passwords in plain text. When password reset is used, the verification code and its expiration time are also processed.
- Monitoring information: website names and URLs configured by users, enabled or disabled status, check intervals, and thresholds.
- Operational data: timestamps, status, HTTP codes, response times, errors, check history, incidents, and diagnostic information.
- Session data: authentication cookies required to maintain sign-in status.

Do not include unnecessary personal information in website names, URLs, or note fields.

### 3. Purposes of Use

Information is used to create and manage accounts; authenticate users and enforce access controls; check websites requested by users; display history, incidents, and reports; send password reset or alert emails; and maintain, protect, and troubleshoot the application.

### 4. Information Storage and Protection

Monitoring data is stored in MongoDB. Some operational data is held only in server memory and may be lost when the server restarts. MongoDB is required to register and sign in. Sign-in sessions are managed server-side, expire, and are deleted when the server restarts.

The application uses measures appropriate to its current configuration, such as password hashing and HttpOnly session cookies. However, no method of electronic transmission or storage can guarantee absolute security. Users should protect their devices and sign-in credentials.

### 5. Sharing with Service Providers

The application does not sell personal information. Information may be processed by providers necessary to deliver features configured by the operator:

- An SMTP email provider may receive email addresses and the information needed to send password reset codes or alerts.
- If AI analysis through Groq is enabled, analysis data may include the hostname, status, HTTP code, error, latency, timestamp, and relevant check history. The application does not send the full URL or query string in these analysis requests.
- Administrators may view and manage accounts, websites, and related data according to their administrative permissions. Users may only view websites assigned to their accounts.

Providers' processing is also subject to their own terms and policies. Information may also be disclosed in response to lawful requests from competent authorities.

### 6. Cookies and Sign-in Sessions

The application uses the `uptime_session` cookie to authenticate sign-in sessions. The cookie is set with the HttpOnly and SameSite=Lax attributes; in production, it is also set as Secure. This cookie is necessary for sign-in and is not used for advertising or tracking.

### 7. Retention and Deletion

Information is retained for as long as needed to operate accounts, provide features, handle incidents, or meet legal obligations. An administrator may delete an account; this revokes its sign-in sessions and removes website assignments as the application currently operates, but does not mean that the website's historical data is deleted. To request access to, correction of, or deletion of personal information, contact the operator for consideration under applicable regulations.

### 8. User Privacy Rights

You may update some account information in the application and submit requests relating to personal data using the contact details below. The operator may need to verify your identity before processing a request. Exercising these rights may be subject to limitations under applicable law.

### 9. Policy Updates and Contact

This Policy may be updated when features, providers, or regulations change. The new version and its effective date will be posted here. For questions or privacy-related requests, contact: vuongnamkhanh2708@gmail.com.
