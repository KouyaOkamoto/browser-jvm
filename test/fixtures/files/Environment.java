/** 比較コマンドが渡す環境変数。Chromeの道具は渡さない */
public class Environment {
    public static void main(String[] args) {
        System.out.println(System.getenv("LANG") + " " + System.getenv("TZ") + " " + System.getenv().get("LANG"));
    }
}
