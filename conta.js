/* Conta e dados na internet (Supabase). Só é carregado quando o app abre pelo endereço na web.
   A chave abaixo é pública por natureza: quem protege os dados são as regras do banco (supabase/migrations). */
'use strict';
self.SaldoConta = ({ marca3d, $, esc, field, banner, toast, open, close, A, abrir, receive, depois, ligou }) => {
  const URL_BANCO = 'https://lvjzvahzruxuvbmxdksl.supabase.co', CHAVE = 'sb_publishable_bRC2L94XmlZiydYOmC0E4Q_1r2CtxYm';
  const AQUI = location.origin + location.pathname, link = new URLSearchParams(location.hash.slice(1));
  /* Um link nunca troca a conta sozinho: alguém poderia mandar um link que abre a conta dele, e a pessoa lançaria os gastos lá. */
  const sb = supabase.createClient(URL_BANCO, CHAVE, { auth: { detectSessionInUrl: false, experimental: { passkey: true } } });
  const leToken = t => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); } catch { return {}; } };
  const donoDoLink = () => leToken(link.get('access_token')).email || '';
  /* Só confere a senha, sem mexer na sessão aberta: entrar de novo derrubaria a verificação em duas etapas. */
  const fiscal = supabase.createClient(URL_BANCO, CHAVE, { auth: { detectSessionInUrl: false, persistSession: false, autoRefreshToken: false, storageKey: 'saldo-claro-confere' } });
  const temCodigo = u => (u?.factors || []).some(f => f.status === 'verified');
  const faltaCodigo = s => temCodigo(s.user) && leToken(s.access_token).aal !== 'aal2';
  let recuperada = null, fator = null, uid = null, user = null, pronto = false, ultimo = new Map();

  /* ---------- mensagens ---------- */
  const semRede = e => e?.name === 'AuthRetryableFetchError' || e?.name === 'FunctionsFetchError' || /fetch|network/i.test(e?.message || '');
  const ERROS = {
    invalid_credentials: 'E-mail ou senha não conferem.',
    email_not_confirmed: 'Falta confirmar seu e-mail. Abra a mensagem que enviamos e toque no link.',
    user_already_exists: 'Já existe uma conta com este e-mail. Volte e toque em Entrar.',
    email_exists: 'Já existe uma conta com este e-mail.',
    weak_password: 'Escolha uma senha mais forte, com pelo menos 8 caracteres, letras e números.',
    same_password: 'A senha nova é igual à atual.',
    email_address_invalid: 'Confira o e-mail digitado.',
    validation_failed: 'Confira o e-mail digitado.',
    mfa_verification_failed: 'Código incorreto. Digite o que aparece agora no app autenticador. Se continuar, confira se a hora do celular está no automático.',
    mfa_challenge_expired: 'O código venceu. Digite o que aparece agora.',
    falta_codigo: 'Digite também o código do app autenticador.',
    signup_disabled: 'A criação de contas está fechada.',
    email_address_not_authorized: 'O app ainda não consegue enviar mensagens para este e-mail. Avise quem cuida do app.',
    over_email_send_rate_limit: 'Muitos e-mails enviados. Espere uma hora e tente de novo.',
    chave_recusada: 'A Pluggy não aceitou esta chave. Confira o Client ID e o Client Secret em Acesso via API.',
    conexao_errada: 'A Pluggy não encontrou a conexão. Confira o itemId e se ela aparece como disponível na API.',
    sem_cartao: 'Esta conexão não tem cartão nem conta. Confira o que você autorizou no banco.',
    sem_chave: 'A chave da Pluggy não está mais guardada. Ligue de novo em Ajustes.',
    pluggy_fora: 'A Pluggy não respondeu agora. Tente de novo mais tarde.',
    pluggy_espera: 'A Pluggy pediu para esperar um pouco. Tente de novo em alguns minutos.',
    push_bloqueado: 'As notificações deste app estão bloqueadas. Libere nas configurações do celular e tente de novo.',
    push_navegador: 'Este navegador não recebe notificações. No Android, use o app instalado pelo Chrome.',
    push_avisos: 'Ligue primeiro os avisos do celular.',
    push_falhou: 'A notificação de teste não saiu. Tente de novo em instantes.',
    passkey_disabled: 'A entrada com digital ainda não está liberada. Use a senha.',
    too_many_passkeys: 'Sua conta chegou ao limite de aparelhos com digital. Remova um para ligar outro.',
    webauthn_credential_not_found: 'Esta digital não está mais ligada à conta. Entre com a senha e ligue de novo em Minha conta.',
    webauthn_challenge_expired: 'Demorou demais. Tente de novo.',
    webauthn_verification_failed: 'A digital não foi aceita. Tente de novo ou use a senha.',
    digital_nao: 'A digital não foi confirmada. Tente de novo ou use a senha.',
    over_request_rate_limit: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
  };
  const texto = e => semRede(e) ? 'Sem conexão. Confira a internet e tente de novo.' : ERROS[e?.code] || 'Não deu certo agora. Tente de novo em instantes.';
  /* O banco recusa quem ativou as duas etapas e entrou só com a senha. Com o app aberto, recomeça e pede o código. */
  const certo = ({ data, error }) => { if (error) { if (pronto && error.message === 'dois_fatores') location.reload(); throw error; } return data; };

  /* ---------- compras do cartão (função "pluggy", no servidor) ---------- */
  const chama = async (funcao, acao, dados) => {
    const d = certo(await sb.functions.invoke(funcao, { body: { acao, ...dados } }));
    return d?.erro ? certo({ error: { code: d.erro, message: d.erro } }) : d;
  };

  const banco = (acao, dados) => chama('pluggy', acao, dados);
  /* Avisos do banco que o celular repassa (função "aviso"). 'novos' = os que ainda não foram lançados. */
  const aviso = (acao, dados) => chama('aviso', acao, dados), novos = async () => certo(await sb.from('registros').select('id').like('id', 'nt-%').limit(300)).map(r => r.id);

  /* Notificação do Saldo Claro neste aparelho. 'ligado' é só para o texto do botão; quem manda é o navegador. */
  const push = {
    ligado: false,
    inscricao: async () => (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription(),
    /* Sair da conta desliga aqui. Quem tinha ligado e entra de novo recebe a notificação de volta; outra pessoa no mesmo aparelho, não. */
    async ve() {
      const pode = window.Notification?.permission === 'granted';
      push.ligado = pode && !!await push.inscricao().catch(() => null);
      if (pode && !push.ligado && localStorage.getItem('saldo-claro-push') === uid) await push.liga().catch(() => {});
    },
    async liga() {
      const falha = code => { throw { code }; };
      if (!window.Notification || !window.PushManager) falha('push_navegador');
      if (await Notification.requestPermission() !== 'granted') falha('push_bloqueado');
      const reg = await navigator.serviceWorker.getRegistration() || falha('push_navegador'), { publica } = await aviso('push_chave');
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      const i = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publica }).catch(() => falha('push_navegador')), j = i.toJSON();
      try { await chama('aviso', 'push_liga', { endereco: j.endpoint, chave: j.keys.p256dh, segredo: j.keys.auth }); } catch (e) { await i.unsubscribe(); throw e; }
      push.ligado = true; localStorage.setItem('saldo-claro-push', uid);
    },
    /* Primeiro no aparelho: sem inscrição, nada chega aqui mesmo que o servidor não responda. */
    async desliga(saindo) { if (!saindo) localStorage.removeItem('saldo-claro-push'); const i = await push.inscricao(); push.ligado = false; if (i) { await i.unsubscribe(); await aviso('push_desliga', { endereco: i.endpoint }).catch(() => {}); } },
  };

  /* Entrar com digital ou rosto (passkey). A digital nunca sai do aparelho: o servidor guarda só uma chave pública.
     DIGITAL, no aparelho, só diz se a tela de entrada mostra o botão. Quem ativou as duas etapas continua precisando do código. */
  const DIGITAL = 'saldo-claro-digital', EXISTE = ['webauthn_credential_exists', 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'];
  const digital = ({ data, error }) => { if (error?.__isWebAuthnError) throw { code: EXISTE.includes(error.code) ? error.code : 'digital_nao' }; return certo({ data, error }); };
  async function digitais() {
    const { data, error } = await sb.auth.passkey.list(), caixa = $('[data-digitais]');
    if (!caixa || error || !window.PublicKeyCredential) return;
    const aqui = localStorage.getItem(DIGITAL);
    if (aqui && !data.length) localStorage.removeItem(DIGITAL);
    caixa.innerHTML = `<div class="in" style="border-top:1px solid var(--line)"><h3>Entrar com digital ou rosto</h3>${data.length ? `<ul class="list">${data.map(k => `<li><span class="gro">${esc(k.friendly_name || 'Aparelho')}<br><span class="sm mut">${k.id === aqui ? 'Este aparelho, ligado' : 'Ligado'} em ${new Date(k.created_at).toLocaleDateString('pt-BR')}</span></span><button type="button" data-a="tiraDigital" data-id="${esc(k.id)}" aria-label="Remover ${esc(k.friendly_name || 'aparelho')}">Remover</button></li>`).join('')}</ul>` : ''}</div>
      ${data.some(k => k.id === aqui) ? '' : `<form data-c="ligaDigital"><p class="mut">O app passa a pedir ao abrir e depois de um minuto fora dele. Vale a digital, o rosto ou o bloqueio de tela. Quem consegue desbloquear este aparelho também consegue entrar na sua conta.</p><input type="email" autocomplete="username" value="${esc(user.email)}" hidden>${senha('atual4', 'Sua senha')}${fim('Ligar neste aparelho')}</form>`}`;
  }
  A.tiraDigital = async e => {
    try { certo(await sb.auth.passkey.delete({ passkeyId: e.id })); } catch (x) { toast(texto(x)); return; }
    if (localStorage.getItem(DIGITAL) === e.id) for (const k of [DIGITAL, CADEADO]) localStorage.removeItem(k);
    toast('Removido. Para entrar por ele, só com a senha.'); await digitais();
  };

  /* Cadeado: onde a digital está ligada, o app pede a digital ao abrir e depois de um minuto fora. É uma tranca de tela, conferida no aparelho;
     quem protege os dados no servidor continua sendo o login. CADEADO guarda de quem é e, depois da primeira vez, qual chave usar. */
  const CADEADO = 'saldo-claro-cadeado', SAIU = 'saldo-claro-saiu', FORA = 60000;
  let trava = null, solta = null, pedido = null, saiu = 0;
  const daChave = () => (localStorage.getItem(CADEADO) || '').split(' ');
  const emFoco = () => document.hasFocus() || new Promise(r => addEventListener('focus', r, { once: true }));
  async function dedo() {
    await emFoco();
    pedido?.abort(); pedido = new AbortController();
    const chave = daChave()[1], id = chave && Uint8Array.from(atob(chave.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const r = await navigator.credentials.get({ signal: pedido.signal, publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required', timeout: 60000, ...(id && { allowCredentials: [{ type: 'public-key', id, transports: ['internal'] }] }) } }).catch(() => null);
    const dono = r?.response.userHandle?.byteLength ? new TextDecoder().decode(r.response.userHandle) : r && r.id === chave && user.id;
    if (!r || dono !== user.id) throw { code: 'digital_nao' };
    localStorage.setItem(CADEADO, user.id + ' ' + r.id);
  }
  function destranca(abriu) { const d = $('#cadeado'); trava = null; document.body.append($('#toast')); d?.remove(); solta?.(abriu); solta = null; }
  /* Devolve true quando abriu e false quando a pessoa preferiu sair da conta. */
  function tranca(u) {
    if (trava || !window.PublicKeyCredential || !localStorage.getItem(DIGITAL)) return trava || true;
    if (!localStorage.getItem(CADEADO)) localStorage.setItem(CADEADO, u.id);
    if (daChave()[0] !== u.id) return true;
    user = u; $('#abre')?.remove();
    const d = document.createElement('dialog'); d.id = 'cadeado'; d.setAttribute('closedby', 'none'); d.setAttribute('aria-labelledby', 'ct');
    d.innerHTML = `${marca3d()}<h2 id="ct" tabindex="-1" autofocus>Saldo Claro bloqueado</h2><form data-c="cadeado">${fim('Usar digital ou rosto')}</form>
      <details><summary>Usar a senha</summary><form data-c="cadeadoSenha"><input type="email" autocomplete="username" value="${esc(u.email)}" hidden>${senha('atual5', 'Sua senha')}${fim('Desbloquear')}</form></details><button type="button" data-a="sair">Sair da conta</button>`;
    d.addEventListener('cancel', e => e.preventDefault());
    d.addEventListener('close', () => { if (trava && d.isConnected) d.showModal(); });
    document.body.append(d); d.showModal(); d.append($('#toast'));
    trava = new Promise(r => solta = r);
    d.querySelector('form').requestSubmit();
    return trava;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saiu = Date.now();
    else if (pronto && saiu && Date.now() - saiu >= FORA) tranca(user);
  });

  /* ---------- telas de fora ---------- */
  const senha = (nome, rotulo, tipo) => field(rotulo, `<input id="c-${nome}" name="${nome}" type="password" required ${tipo === 'nova' ? 'minlength="8" ' : ''}autocomplete="${tipo === 'nova' ? 'new-password' : 'current-password'}">`);
  const email = (v = '') => field('E-mail', `<input id="c-email" name="email" type="email" required autocomplete="email" autocapitalize="none" value="${esc(v)}">`);
  const ver = '<label class="row"><input type="checkbox" data-ver>Mostrar senha</label>';
  const codigo = '<label class="f">Código de 6 números<input id="c-codigo" name="codigo" required inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7"></label>';
  const usaCodigo = async (factorId, c) => certo(await sb.auth.mfa.challengeAndVerify({ factorId, code: c.replace(/\D/g, '') }));
  const meuFator = async () => certo(await sb.auth.mfa.listFactors()).totp[0]?.id;
  const fim = botao => `<p class="neg" data-er role="alert" hidden></p><button class="p">${botao}</button>`;
  const ir = (v, t) => `<button type="button" data-ir="${v}">${t}</button>`;
  const TELAS = {
    entrar: v => ['Entrar', `${email(v)}${senha('senha', 'Senha')}${ver}${fim('Entrar')}`, ir('criar', 'Criar conta') + ir('esqueci', 'Esqueci a senha')],
    digital: () => ['Entrar', fim('Entrar com digital ou rosto'), ir('comSenha', 'Usar a senha')],
    criar: v => ['Criar conta', `${field('Seu nome', '<input id="c-nome" name="nome" required maxlength="60" autocomplete="name">')}${email(v)}${senha('senha', 'Senha, com 8 caracteres ou mais', 'nova')}${ver}${fim('Criar conta')}`, ir('entrar', 'Já tenho conta')],
    esqueci: v => ['Esqueci a senha', `<p>Enviamos um link para você escolher uma senha nova.</p>${email(v)}${fim('Enviar link')}`, ir('entrar', 'Voltar')],
    nova: v => ['Escolha uma senha nova', `<p>Conta: <b style="overflow-wrap:anywhere">${esc(v)}</b></p><p class="mut">Se este não é o seu e-mail, feche esta página.</p>${senha('senha', 'Senha nova, com 8 caracteres ou mais', 'nova')}<div data-codigo hidden></div>${ver}${fim('Salvar senha')}`, ''],
    codigo: () => ['Digite o código', `<p>Abra o app autenticador e copie o código do Saldo Claro.</p>${codigo}${fim('Entrar')}<p class="sm mut">Perdeu o app autenticador? Cadastre de novo com a chave que você guardou ao ativar.</p>`, ir('sair', 'Sair desta conta')],
  };
  function tela(nome, v = '', aviso = '') {
    /* Com a digital ligada, a entrada mostra só ela; a senha fica a um toque. */
    if (nome === 'comSenha') nome = 'entrar'; else if (nome === 'entrar' && !aviso && window.PublicKeyCredential && localStorage.getItem(DIGITAL)) nome = 'digital';
    const [titulo, campos, outros] = TELAS[nome](v);
    document.body.dataset.fora = nome;
    if (!$('#top .marca3d')) $('#top').innerHTML = marca3d() + '<h1>Saldo Claro</h1><p>Cada total, explicado.</p>';
    $('#main').innerHTML = `<div class="porta">${aviso ? `<p class="hint" role="status">${esc(aviso)}</p>` : ''}<h2 tabindex="-1">${titulo}</h2><form data-c="${nome}">${campos}</form>${outros ? `<div class="outros">${outros}</div>` : ''}</div>`;
    $('#main h2').focus({ preventScroll: true });
  }
  function semDados() {
    $('#main').innerHTML = '<div class="empty"><h2>Não consegui buscar seus dados</h2><p>Confira a internet. O que você já lançou está guardado na sua conta.</p><button class="p" data-ir="denovo">Tentar de novo</button></div>';
  }

  /* ---------- dados ---------- */
  async function busca() {
    const m = new Map(), passo = 1000;
    for (let i = 0; ; i += passo) {
      const l = certo(await sb.from('registros').select('id,d').order('id').range(i, i + passo - 1));
      for (const r of l) m.set(r.id, r.d);
      if (l.length < passo) return m;
    }
  }
  const store = {
    async save(ch) {
      certo(await sb.rpc('salvar', { ch }));
      for (const [id, d] of ch) d ? ultimo.set(id, d) : ultimo.delete(id);
    },
    /* Sem conexão, volta ao último estado que o banco confirmou: a tela não pode mostrar o que não foi salvo. */
    async reload() { receive(new Map(ultimo)); ultimo = await busca(); receive(new Map(ultimo)); },
  };
  async function entrar(sessao) {
    if (faltaCodigo(sessao)) { tela('codigo'); return; }
    user = sessao.user; uid = user.id;
    delete document.body.dataset.fora;
    $('#main').innerHTML = '<p class="mut">Abrindo seus dados…</p>';
    try { ultimo = await busca(); } catch (e) { if (e?.message === 'dois_fatores') { uid = null; tela('codigo'); } else semDados(); return; }
    pronto = true; push.ve();
    abrir(store, new Map(ultimo));
  }
  /* Ao voltar para o app, busca o que mudou em outro aparelho. */
  const atualiza = () => { if (pronto && document.visibilityState === 'visible') depois(() => store.reload()); };
  document.addEventListener('visibilitychange', atualiza);
  addEventListener('online', () => pronto ? atualiza() : uid && inicio());

  async function inicio() {
    if (location.hash) history.replaceState(null, '', AQUI);
    if (link.get('type') === 'recovery' && donoDoLink()) { tela('nova', donoDoLink()); return; }
    const { data, error } = await sb.auth.getSession(), s = data?.session;
    if (!s && semRede(error)) { semDados(); return; }
    if (link.get('error_code')) { tela('entrar', '', 'Este link venceu ou já foi usado. Peça outro, se precisar.'); return; }
    if (!s) {
      tela('entrar', '', link.get('message') ? 'Primeiro link confirmado. Falta tocar no link enviado ao outro e-mail.' : link.get('access_token') ? 'E-mail confirmado. Agora entre com sua senha.' : '');
      /* Abriu sem estar logado: já pede a digital. Quem acabou de tocar em Sair não quer entrar de novo. */
      if (sessionStorage.getItem(SAIU)) sessionStorage.removeItem(SAIU); else $('form[data-c=digital]')?.requestSubmit();
      return;
    }
    if (!await tranca(s.user)) return;
    await entrar(s);
    if (link.get('type') === 'email_change') toast('E-mail confirmado.');
  }

  /* Saiu ou trocou de conta em outra aba: recomeça, para nunca misturar dados de duas pessoas. */
  sb.auth.onAuthStateChange((_, s) => { if (uid && s?.user?.id !== uid) location.reload(); else if (uid) user = s.user; });

  /* ---------- minha conta ---------- */
  const nome = () => user?.user_metadata?.nome || '';
  A.conta = () => { open('Minha conta', `
    <form data-c="nome"><h3>Nome</h3>${field('Como quer ser chamado', `<input id="c-nome" name="nome" required maxlength="60" autocomplete="name" value="${esc(nome())}">`)}${fim('Salvar nome')}</form>
    <form data-c="email"><h3>E-mail</h3><p class="mut">Hoje: ${esc(user.email)}</p>${field('E-mail novo', '<input id="c-email" name="email" type="email" required autocomplete="email" autocapitalize="none">')}${senha('atual', 'Sua senha')}${fim('Trocar e-mail')}</form>
    <form data-c="senha"><h3>Senha</h3><input type="email" autocomplete="username" value="${esc(user.email)}" hidden>${senha('atual2', 'Senha atual')}${senha('senha', 'Senha nova, com 8 caracteres ou mais', 'nova')}${ver}<p class="sm mut">Os outros aparelhos vão precisar entrar de novo.</p>${fim('Trocar senha')}</form>
    <form data-c="${temCodigo(user) ? 'desativar' : 'ativar'}"><h3>Verificação em duas etapas</h3>${temCodigo(user)
      ? `<p class="ok">Ativada</p><p class="mut">Para desativar, confirme a senha e o código.</p>${senha('atual3', 'Sua senha')}${codigo}${fim('Desativar')}`
      : `<p class="mut">Além da senha, o app pede um código do app autenticador, como o Google Authenticator. Instale um antes de começar.</p>${senha('atual3', 'Sua senha')}${fim('Ativar')}`}</form><div data-digitais></div>`); digitais().catch(() => {}); };
  function telaAtivar(t) {
    fator = t.id;
    open('Ativar duas etapas', `<form data-c="confirmar">
      <h3>1. Cadastre no app autenticador</h3><p>Se ele está neste aparelho, toque no botão. Se está em outro, leia o desenho com a câmera dele.</p>
      <a class="botao" href="${esc(t.totp.uri)}">Abrir no app autenticador</a><img class="qr" alt="Código QR para o app autenticador" src="data:image/svg+xml,${encodeURIComponent(t.totp.qr_code.slice(t.totp.qr_code.indexOf(',') + 1))}">
      <h3>2. Guarde esta chave</h3><p>Se perder o celular, só ela coloca o código de volta. Guarde fora dele, em papel ou no gerenciador de senhas.</p>
      <p class="hint num" id="c-chave" style="white-space:normal;overflow-wrap:anywhere">${esc(t.totp.secret)}</p><button type="button" data-copia>Copiar chave</button>
      <label class="row"><input type="checkbox" required>Já guardei a chave</label>
      <h3>3. Digite o código que apareceu</h3>${codigo}${fim('Ativar')}</form>`);
  }
  A.pluggy = () => open('Ligar com a Pluggy', `<form data-c="pluggy" autocomplete="off">
      <p>No site <b>passport.pluggy.ai</b>, abra <b>Acesso via API</b>, escolha suas conexões e toque em <b>Criar acesso</b>. Copie os três dados para cá.</p>
      ${field('Client ID', '<input id="c-cliente" name="cliente" required autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="60">')}
      ${field('Client Secret', '<input id="c-segredo" name="segredo" type="password" required autocomplete="off" maxlength="300">')}
      ${field('itemId de cada banco, um por linha', '<textarea id="c-itens" name="itens" rows="3" required autocapitalize="none" spellcheck="false"></textarea>')}
      <p class="hint">A chave só permite ler. Ela fica cifrada no servidor e não aparece de novo no app. Você pode desligar aqui ou no site da Pluggy.</p>${fim('Ligar')}</form>`);
  A.sair = async () => {
    await depois(() => {});
    await push.desliga(true).catch(() => {});
    sessionStorage.setItem(SAIU, '1');
    const { error } = await sb.auth.signOut({ scope: 'local' });
    if (error) { sessionStorage.removeItem(SAIU); toast(texto(error)); } else if (!uid) { sessionStorage.removeItem(SAIU); destranca(false); tela('entrar'); }
  };

  const confere = async password => { certo(await fiscal.auth.signInWithPassword({ email: user.email, password })); await fiscal.auth.signOut({ scope: 'local' }); };
  const ENVIA = {
    async entrar(f) { await entrar(certo(await sb.auth.signInWithPassword({ email: f.email, password: f.senha })).session); },
    async cadeado() { await dedo(); destranca(true); },
    /* Entrou com a senha porque a digital falhou: esquece qual chave usar, para procurar de novo na próxima vez. */
    async cadeadoSenha(f) { await confere(f.atual5); pedido?.abort(); localStorage.setItem(CADEADO, user.id); destranca(true); },
    async digital() {
      await emFoco();
      try { const { session } = digital(await sb.auth.signInWithPasskey()); if (daChave()[0] !== session.user.id) localStorage.setItem(CADEADO, session.user.id); await entrar(session); }
      catch (x) { if (x?.code === 'webauthn_credential_not_found') localStorage.removeItem(DIGITAL); throw x; }
    },
    async ligaDigital(f) {
      await confere(f.atual4);
      try { localStorage.setItem(DIGITAL, digital(await sb.auth.registerPasskey()).id); }
      catch (x) { if (!EXISTE.includes(x?.code)) throw x; localStorage.setItem(DIGITAL, 'sim'); }
      localStorage.setItem(CADEADO, user.id);
      close(); toast('Pronto. Na próxima vez, entre com a digital ou o rosto.');
    },
    async criar(f) {
      const d = certo(await sb.auth.signUp({ email: f.email, password: f.senha, options: { data: { nome: f.nome }, emailRedirectTo: AQUI } }));
      if (d.session) await entrar(d.session);
      else tela('entrar', f.email, 'Enviamos um link para o seu e-mail. Toque nele para confirmar e depois entre aqui. Se você já tinha conta, é só entrar.');
    },
    async esqueci(f) {
      certo(await sb.auth.resetPasswordForEmail(f.email, { redirectTo: AQUI }));
      tela('entrar', f.email, 'Se existe conta com este e-mail, o link está a caminho. Olhe também o spam.');
    },
    async nova(f) {
      recuperada ||= certo(await sb.auth.setSession({ access_token: link.get('access_token'), refresh_token: link.get('refresh_token') })).session;
      if (faltaCodigo(recuperada)) {
        const caixa = $('[data-codigo]');
        if (caixa.hidden) { caixa.innerHTML = codigo; caixa.hidden = false; throw { code: 'falta_codigo' }; }
        await usaCodigo(await meuFator(), f.codigo);
        recuperada = certo(await sb.auth.getSession()).session;
      }
      certo(await sb.auth.updateUser({ password: f.senha }));
      await sb.auth.signOut({ scope: 'others' });
      await entrar(certo(await sb.auth.getSession()).session);
      toast('Senha nova salva.');
    },
    async codigo(f) {
      await usaCodigo(await meuFator(), f.codigo);
      await entrar(certo(await sb.auth.getSession()).session);
    },
    async ativar(f) {
      await confere(f.atual3);
      for (const x of certo(await sb.auth.mfa.listFactors()).all) if (x.status !== 'verified') certo(await sb.auth.mfa.unenroll({ factorId: x.id }));
      telaAtivar(certo(await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Autenticador', issuer: 'Saldo Claro' })));
    },
    async confirmar(f) {
      await usaCodigo(fator, f.codigo);
      user = certo(await sb.auth.getUser()).user;
      close(); toast('Duas etapas ativadas. Os outros aparelhos vão precisar entrar de novo.');
    },
    async desativar(f) {
      await confere(f.atual3);
      const id = await meuFator();
      await usaCodigo(id, f.codigo);
      certo(await sb.auth.mfa.unenroll({ factorId: id }));
      certo(await sb.auth.refreshSession());
      user = certo(await sb.auth.getUser()).user;
      close(); toast('Duas etapas desativadas.');
    },
    async pluggy(f) {
      const itens = [...new Set(f.itens.toLowerCase().match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || [])];
      ligou((await banco('guarda', { cliente: f.cliente.trim(), segredo: f.segredo.trim(), itens, contas: true })).cartoes);
    },
    async nome(f) { user = certo(await sb.auth.updateUser({ data: { nome: f.nome } })).user; close(); toast('Nome salvo.'); },
    async email(f) {
      await confere(f.atual);
      user = certo(await sb.auth.updateUser({ email: f.email }, { emailRedirectTo: AQUI })).user;
      close();
      toast(user.email.toLowerCase() === f.email.toLowerCase() ? 'E-mail alterado.' : 'Enviamos links de confirmação. O e-mail só muda depois que você tocar neles.');
    },
    async senha(f) {
      await confere(f.atual2);
      certo(await sb.auth.updateUser({ password: f.senha, current_password: f.atual2 }));
      await sb.auth.signOut({ scope: 'others' });
      close(); toast('Senha alterada.');
    },
  };
  document.addEventListener('submit', async e => {
    const form = e.target, acao = ENVIA[form.dataset.c];
    if (!acao) return;
    e.preventDefault();
    const botao = form.querySelector('button.p'), er = form.querySelector('[data-er]'), f = Object.fromEntries(new FormData(form));
    for (const k of ['email', 'nome']) if (f[k]) f[k] = f[k].trim();
    er.hidden = true; botao.disabled = true; botao.setAttribute('aria-busy', 'true');
    try { await acao(f); } catch (x) { er.textContent = x?.code === 'invalid_credentials' && uid ? 'A senha atual não confere.' : texto(x); er.hidden = false; }
    botao.disabled = false; botao.removeAttribute('aria-busy');
  });
  document.addEventListener('click', e => {
    if (e.target.closest('[data-copia]')) { navigator.clipboard.writeText($('#c-chave').textContent).then(() => toast('Chave copiada. Guarde em um lugar seguro.'), () => toast('Não consegui copiar. Anote a chave.')); return; }
    const b = e.target.closest('[data-ir]');
    if (!b) return;
    if (b.dataset.ir === 'denovo') inicio(); else if (b.dataset.ir === 'sair') A.sair(); else tela(b.dataset.ir, $('#c-email')?.value || '');
  });
  document.addEventListener('change', e => {
    if (e.target.matches('[data-ver]')) for (const i of e.target.form.querySelectorAll('[name^=senha],[name^=atual]')) i.type = e.target.checked ? 'text' : 'password';
  });

  navigator.serviceWorker?.register('sw.js').catch(() => {});
  inicio();
  return { banco, aviso, novos, push, url: URL_BANCO + '/functions/v1/aviso', nome, texto, ajustes: () => `<h3>Minha conta</h3><p class="mut">${nome() ? esc(nome()) + ', ' : ''}${esc(user?.email || '')}</p><button data-a="conta">Nome, e-mail, senha, digital e duas etapas</button><button data-a="sair">Sair da conta</button>` };
};
