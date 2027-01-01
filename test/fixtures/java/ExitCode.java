public class ExitCode {
    public static void main(String[] args) {
        System.out.print("before");
        System.exit(Integer.parseInt(args[0]));
    }
}
