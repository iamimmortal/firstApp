// ...existing code...
import express from 'express';
import axios from 'axios';
import xsenv from '@sap/xsenv';
// ...existing code...

const app = express();
const port = process.env.PORT || 3000;

const SERVICE_URL = "https://a396c05d-a792-494b-a9f2-5b3f674def78.abap.ap21.hana.ondemand.com/sap/opu/odata4/sap/zsb_deployrel_v4/srvd/sap/zsd_deploy/0001/ZC_RELEASE";
console.log('USER_EMAIL set:', !!process.env.USER_EMAIL, process.env.USER_EMAIL);
console.log('PASSWORD set:', !!process.env.PASSWORD);

xsenv.loadEnv();
let abapCredentials;
try {
    abapCredentials = xsenv.getServices({ abap: { name: 'abap_system' } }).abap;
} catch (error) {
    console.error("Failed to load abap_system service binding:", error.message);
    abapCredentials = null;
}

const getAbapCredentials = () => {
    if (abapCredentials?.uaa) return abapCredentials.uaa;

    const clientid = process.env.ABAP_CLIENT_ID || process.env.CLIENTID || 'sb-17a98f52-e0e5-4046-95bd-d80bfb16522b!b131677|abap-trial-service-broker!b18767';
    const clientsecret = process.env.ABAP_CLIENT_SECRET || process.env.CLIENTSECRET || '7e34043d-e55d-4249-8810-0ffdf43aaa48$XzoDTu-5JW2H7RSFVGBJQRiwnO3F1MsZc00HjmSkMdY=';
    const url = process.env.ABAP_URL || process.env.UAA_URL || process.env.XS_UAA_URL || 'https://a396c05d-a792-494b-a9f2-5b3f674def78.abap.ap21.hana.ondemand.com';

    if (clientid && clientsecret && url) {
        return { clientid, clientsecret, url };
    }

    throw new Error('Missing SAP ABAP/UAA credentials. Bind the abap_system service or set ABAP_CLIENT_ID, ABAP_CLIENT_SECRET, and ABAP_URL.');
};

// Email helpers - Mailgun configuration
const getMailgunConfig = () => {
    const domain = process.env.MAILGUN_DOMAIN || 'sandboxc52bedd20ab44fc29e9702701620508f.mailgun.org';
    const apiKey = process.env.API_KEY || 'b2bfb0192041d5fe117077e5e27e20cd-11c539c0-dd4a8dec';
    if (!domain || !apiKey) throw new Error('Missing email config: set MAILGUN_DOMAIN and API_KEY');
    return { domain, apiKey };
};

const escapeHtml = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') return escapeHtml(JSON.stringify(v));
    return String(v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
};

const buildHtmlTable = (payload) => {
    const items = Array.isArray(payload?.value) ? payload.value : [];
    if (!items.length) return '<p>No data</p>';
    const keys = Object.keys(items[0]).filter(k => !k.startsWith('__') && !k.startsWith('#'));
    const headerRow = keys.map(k => `<th>${escapeHtml(k)}</th>`).join('');
    const rows = items.map(item => {
        const cols = keys.map(k => `<td>${escapeHtml(item[k])}</td>`).join('');
        return `<tr>${cols}</tr>`;
    }).join('');
    return `
        <table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;">
            <thead><tr>${headerRow}</tr></thead>
            <tbody>${rows}</tbody>
        </table>
    `;
};

const sendEmailWithPayload = async ({ to, subject, htmlBody, payload }) => {
    const { domain, apiKey } = getMailgunConfig();
    const from = process.env.EMAIL_FROM || `postmaster@${domain}`;
    const toEmail = to || process.env.EMAIL_TO;
    
    const data = new URLSearchParams();
    data.append('from', from);
    data.append('to', toEmail);
    data.append('subject', subject || 'RAP payload');
    data.append('html', htmlBody);
    
    // Add JSON payload as attachment
    const payloadJson = JSON.stringify(payload, null, 2);
    data.append('attachment', new Blob([payloadJson], { type: 'application/json' }));
    
    try {
        const response = await axios.post(
            `https://api.mailgun.net/v3/${domain}/messages`,
            data,
            {
                auth: {
                    username: 'api',
                    password: apiKey
                },
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                }
            }
        );
        return response.data;
    } catch (error) {
        throw new Error(`Failed to send email via Mailgun: ${error.response?.data?.message || error.message}`);
    }
};

// ...existing code...

const _getAccessToken = async () => {
    const { clientid, clientsecret, url } = getAbapCredentials();
    const tokenUrl = `${url}/oauth/token`;

    try {
        const response = await axios.post(
            tokenUrl,
            new URLSearchParams({
                grant_type: 'password',
                username: process.env.USER_EMAIL,
                password: process.env.PASSWORD
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                auth: {
                    username: clientid,
                    password: clientsecret
                }
            }
        );
        return { accessToken: response.data.access_token };
    } catch (error) {
        throw { message: 'Error in getting access token', error: error.response?.data || error.message };
    }
};

const makeQuery = async (serviceUrl, accessToken) => {
    try {
        const response = await axios.get(serviceUrl, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: "application/json"
            }
        });
        return { responseBody: response.data };
    } catch (error) {
        throw {
            message: 'Failed to receive RAP details',
            error: error.response?.data || error.message
        };
    }
};

app.get('/', async (req, res) => {
    try {
        const tokenResult = await _getAccessToken();
        const queryResult = await makeQuery(SERVICE_URL, tokenResult.accessToken);

        const htmlTable = buildHtmlTable(queryResult.responseBody);
        await sendEmailWithPayload({
            to: 'drmourya5@gmail.com',//process.env.EMAIL_TO,
            subject: `RAP payload ${new Date().toISOString()}`,
            htmlBody: `<p>Attached payload and table below:</p>${htmlTable}`,
            payload: queryResult.responseBody
        });

        res.send(`<p> Result from RAP Service: ${JSON.stringify(queryResult.responseBody)}</p>`);
    } catch (error) {
        const message = error?.message || String(error);
        const errorDetails = typeof error?.error === 'object' ? JSON.stringify(error.error) : error?.error;
        res.status(500).send(`ERROR: ${message} | FULL ERROR: ${errorDetails ?? 'undefined'}`);
    }
});

app.listen(port, "0.0.0.0", () => {
    console.log(`Application listening on port ${port}!`);
});
// ...existing code...