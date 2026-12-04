# Escudo do Mestre

Aplicação local para organizar campanhas de RPG de mesa. Reúne cenas e etapas narrativas, pontos de interesse com testes e itens, fichas de agentes e NPCs, rastreador de combate, rolagem de dados e consulta de regras.

## Requisitos

- Python 3.8 ou superior
- Navegador moderno
- PyInstaller (opcional, apenas para gerar o executável)

O servidor e a aplicação não precisam de dependências Python externas para uso normal.

## Organização das cenas

O fluxo é **Campanha → Cena → Etapa → Ponto de Interesse → Testes → Itens e pistas**. A etapa representa um momento narrativo; o ponto organiza o local do achado. Itens e pistas podem ser achados diretos do ponto ou ficar associados a um ou mais testes do mesmo ponto, aparecendo junto deles. NPCs podem valer para a cena inteira ou aparecer somente nas etapas marcadas.

Registros importados sem vínculos válidos são preservados e exibidos na seção **Conteúdo sem vínculo válido**, onde podem ser associados novamente sem serem movidos automaticamente para outra etapa.

## Tabuleiro da campanha

A aba **Tabuleiro** mostra as cenas como cartões conectados por transições; arraste o fundo da malha para navegar, arraste os cartões para organizar o fluxo e abra cada mapa clicando na cena. Dentro do mapa, carregue uma imagem PNG, JPEG ou WebP de até 4 MB, habilite a grade opcional e encaixe tokens de agentes/NPCs ou marcadores de cenas, pontos e pistas. A grade mantém células quadradas, alinhadas ao mapa e maior que a imagem; o botão **Grade = token** dimensiona uma célula ao diâmetro do token e ativa a grade. Mapa e grade se deslocam juntos mesmo com zoom reduzido. Use as abas **Ferramentas** e **Rolagem de dados** na barra superior para adicionar tokens e marcadores ou rolar dados. Não há painel de detalhes ao selecionar objetos: clique com o botão direito em um token ou marcador para travá-lo/destravá-lo ou removê-lo. Elementos travados não podem ser arrastados nem movidos pelas setas. Arraste o espaço vazio para mover a vista; selecione um token e use as setas para movê-lo em passos da grade. Tokens usam o retrato da ficha quando disponível, com recorte circular focado no rosto, e aceitam uma imagem personalizada. Ajuste o zoom pelos botões ou pela roda do mouse; o mapa se adapta ao espaço disponível e pode ser ampliado até 300%. Ao clicar em **Modo jogo**, uma janela separada abre a cena atual em modo somente leitura, sem controles de edição; os controles de zoom e **Ajustar** continuam disponíveis para enquadrar o mapa sem alterar os dados. A janela exibe o mapa e recebe alterações salvas no tabuleiro; permita pop-ups no navegador. Pressione Esc ou feche a janela para sair.

Na visão de conexões, também é possível focar a malha e navegar pelas setas do teclado.

As posições, travas, imagens, grade, transições e associações são salvas no SQLite e acompanham o **Backup completo** em JSON. As imagens dos mapas e tokens são carregadas apenas ao abrir uma cena ou gerar o backup, evitando baixar todos os arquivos a cada atualização da interface. As rolagens do tabuleiro reutilizam as regras atuais da Central de Dados e também aparecem no histórico.

Use **Avançar** e **Voltar** no mapa para mudar de cena no tabuleiro e, se estiver aberto, no **Modo jogo**. Ao avançar, as transições configuradas na visão geral têm prioridade: quando há mais de uma, escolha o destino; sem transições de saída, o avanço segue a ordem das cenas. Voltar acompanha o caminho percorrido; ao abrir uma cena diretamente, usa as transições de entrada ou, se não houver, a ordem das cenas. Se houver várias cenas anteriores, escolha uma delas. A confirmação aparece no mapa; se a janela de jogo não responder, confira se está aberta no mesmo navegador e endereço local. Abrir outra cena pela visão geral continua permitindo que o mestre a edite sem alterar a janela de jogo e inicia um novo caminho.

No topo do mapa, as subabas **Mapa**, **Ferramentas**, **Vídeos**, **Imagens**, **Mesa de som**, **Grade** e **Rolagem de dados** agrupam seus respectivos controles. Clique novamente na aba aberta para fechá-la. O botão **Modo jogo** permanece acessível em todas elas. As abas **Vídeos** e **Imagens** permitem salvar, exibir, baixar e excluir seus arquivos; o título é o nome do arquivo. Os vídeos MP4/WebM têm limite de 4 GB e são salvos em blocos no banco local, exigindo espaço livre em disco; imagens PNG/JPEG/WebP têm limite de 4 MB. A aba de vídeos também permite pausar, reproduzir, ajustar o volume e controlar o loop no modo jogo. A imagem permanece até **Voltar ao mapa** ou uma transição; o vídeo volta ao mapa ao terminar, exceto quando o loop está ativado. As imagens acompanham o backup JSON, mas **os vídeos não**: após importar uma campanha, adicione-os novamente. Vídeos incluídos em backups JSON antigos ainda podem ser importados.

A **Mesa de som** também está disponível na visão geral do tabuleiro. Salve arquivos MP3, WAV, OGG ou M4A de até 4 GB para a campanha e reproduza várias faixas simultaneamente, com pausa, volume e loop independentes. O áudio toca na janela do mestre e continua ao trocar de cena ou aba; ao trocar de campanha, ele para. Os arquivos ficam no banco local e exigem espaço em disco. **Áudios não acompanham o backup JSON** e devem ser adicionados novamente após a importação.

Se o navegador bloquear a reprodução automática com som, o vídeo começa sem som e o painel do mestre avisa; clique em **Ativar som** na janela de jogo para liberar o áudio. Se o navegador bloquear até a reprodução sem som, use **Reproduzir vídeo** na janela de jogo.

## Executar localmente

1. Baixe ou clone este repositório.
2. Na pasta do projeto, execute:

   ```powershell
   python server.py
   ```

3. Acesse <http://127.0.0.1:8000>. O servidor também tenta abrir o endereço no navegador.
4. Para encerrar, pressione `Ctrl+C` no terminal.

Os dados são salvos em `escudo_mestre.db`, criado ao lado do servidor na primeira execução. Esse banco contém os dados das campanhas e não é versionado; faça cópias de segurança se necessário.

## Exportar e transferir campanhas

Use **Backup completo (sem vídeos e áudios)** para transferir a campanha. O arquivo inclui fichas, retratos, mapas, imagens personalizadas de tokens, imagens de impacto, estado do rastreador de combate e progresso do Termo; ao importar, os vínculos com agentes, NPCs, cenas e conteúdo são remapeados para os novos IDs. Vídeos e áudios precisam ser adicionados novamente após a importação. O JSON enxuto para IA omite imagens e campos vazios, então não deve ser usado como backup fiel.

## Gerar executável para Windows

Execute `GERAR_EXE.bat` em um terminal ou com duplo clique. O script instala/atualiza o PyInstaller e gera `dist\EscudoDoMestre.exe`.

- Para manter dados existentes, coloque `escudo_mestre.db` ao lado do executável.
- Sem um banco existente, a aplicação cria um banco novo na primeira execução.

### Aviso do Windows Smart App Control

O executável gerado pelo script ainda não possui assinatura digital. O Smart App Control pode bloquear aplicativos sem uma assinatura confiável e não oferece uma exceção para liberar apenas um arquivo. Para uso próprio, execute `python server.py`; para distribuir o `.exe`, assine-o com um certificado de assinatura de código confiável. Não desative a proteção do Windows apenas para executar um binário desconhecido.

## Testes

Execute os testes automatizados com:

```powershell
python -m unittest discover -s tests -v
```

## Estrutura do projeto

```text
├── server.py                 # Servidor HTTP local e API
├── config.py                 # Endereço do servidor e caminho do banco
├── database.py               # Inicialização e estrutura SQLite
├── routes_get.py             # Rotas de leitura da API
├── routes_post.py            # Rotas de criação da API
├── routes_update_delete.py   # Rotas de atualização e exclusão da API
├── scene_relations.py        # Validação dos vínculos entre cena, etapa, POI e NPC
├── board_relations.py        # Validação de fichas, marcadores e imagens do tabuleiro
├── index.html                # Interface principal
├── css/                      # Estilos da aplicação, incluindo o tabuleiro
├── js/                       # Estado, interface e funcionalidades, incluindo o tabuleiro
├── assets/                   # Recursos visuais
├── tests/                    # Testes automatizados
├── AGENTS.md                 # Convenções para manutenção assistida
└── GERAR_EXE.bat             # Empacotamento para Windows
```

## Dados e privacidade

A aplicação usa SQLite local e serve a interface em `127.0.0.1`; os dados das campanhas permanecem no arquivo de banco de dados da máquina. Não compartilhe esse arquivo sem verificar seu conteúdo.

A API aceita apenas o endereço local do servidor, valida a origem das requisições e exige JSON nas operações de escrita, exceto no envio binário de vídeos e áudios.
