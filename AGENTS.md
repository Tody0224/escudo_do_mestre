# Instruções para agentes

## Contexto do projeto

- Aplicação local de campanha: backend Python com biblioteca padrão, SQLite e interface HTML/CSS/JavaScript sem framework.
- O servidor deve continuar vinculado a `127.0.0.1` por padrão.
- `server.py` expõe a API e os recursos estáticos; `database.py` controla conexões e schema.
- `routes_get.py`, `routes_post.py` e `routes_update_delete.py` implementam operações da API.
- `js/state.js` mantém o estado e a função `api`; os outros arquivos em `js/` renderizam as telas e ações.

## Regras para mudanças

- Preserve os dados locais: alterações de schema devem ser aditivas e idempotentes, sem apagar ou recriar o banco existente.
- Use `with get_db() as conn` para que transações e fechamento da conexão sejam consistentes.
- Use parâmetros SQL para valores. Valide identificadores de tabela/coluna antes de interpolá-los em SQL.
- Respostas da API devem ser JSON com status HTTP apropriado; não transforme falhas em respostas de sucesso.
- Sirva somente os recursos estáticos da interface; não exponha arquivos Python, configuração ou banco de dados.
- Use `esc()` ao inserir conteúdo fornecido pelo usuário em HTML e mantenha alterações de estado via `api()`.
- Preserve o fluxo Campanha → Cena → Etapa → Ponto de Interesse → Testes → Itens/pistas; achados diretos continuam permitidos, e cada teste associado ao item deve pertencer ao mesmo ponto e cena.
- Itens podem ser revelados por vários testes do mesmo ponto; excluir um teste remove apenas sua associação, sem apagar o item.
- NPCs sem etapas vinculadas são da cena inteira; com presença em etapas, mantenha a distinção explícita mesmo se uma etapa for removida.
- Tokens de agentes devem pertencer à campanha do mapa; tokens de NPCs e marcadores de pontos/itens devem pertencer à cena. Marcadores de cena só podem apontar para outra cena da mesma campanha.
- Preserve mapas, grade, posições de tokens/marcadores e transições na exportação/importação completa da campanha; valide imagens como PNG, JPEG ou WebP.
- Não reatribua silenciosamente conteúdo importado sem vínculo; mantenha-o visível para associação manual.
- Preserve o uso de dependências da biblioteca padrão em tempo de execução; PyInstaller é opcional para empacotar.
- Mantenha textos de interface e documentação em português brasileiro.

## Verificação

- Testes: `python -m unittest discover -s tests -v`
- Sintaxe Python: `python -m py_compile server.py config.py database.py routes_get.py routes_post.py routes_update_delete.py scene_relations.py board_relations.py`
- Sintaxe JavaScript: `node --check js\<arquivo>.js`

Não use `escudo_mestre.db`, arquivos de build ou dados locais como fixtures de teste.
